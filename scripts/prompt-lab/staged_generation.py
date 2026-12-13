"""Transport separately generated campaign and channel reports without rewriting them."""
from copy import deepcopy
import json
import re

def analysis_prompt_contents(versions, channel):
    return [versions[key]['content'] for key in (channel, 'readability')]

def visual_analysis_instructions(job):
    channel = job.get('period', {}).get('channel', job['frozen_input'].get('channel'))
    prompt = '\n\n'.join(analysis_prompt_contents(job['versions'], channel))
    contract = job.get('_presentation_contract')
    if contract:
        prompt += ('\n\nOutput structure: Use exactly these section IDs in this order: '
                   + json.dumps(contract['sections'], ensure_ascii=False)
                   + '. Every block must use the corresponding section_id and scope '
                   + json.dumps(contract['scope'], ensure_ascii=False)
                   + '. Include substantive blocks for every section in both languages. '
                     'Keep these IDs unchanged; visible titles remain your choice.')
    if "supplemental_dataset_policy" not in job["frozen_input"]:
        return prompt
    return prompt + (
        '\n\nContent Testing creative scope (binding): analyze, compare, and cite only '
        'creative assets explicitly registered to the current testing scope in frozen_input. '
        'For a Campaign stage, use only assets mapped to that exact Campaign. For channel '
        'and Overview stages, use only the registered testing assets and completed in-scope '
        'reports supplied for this run. Read local files only for those registered assets. '
        'Do not search ad accounts, project folders, the web, or prior conversations to find '
        'replacement or comparison creatives outside the test. Authorized background and '
        'market research may inform context only. If test asset membership cannot be confirmed, '
        'skip the asset and state the gap only if it affects the decision.'
        '\n\nUse the registered presentation_datasets first, including program-calculated CPC where available. Never repackage frozen_input as a supplemental dataset or cite local paths. If a snapshot metric is not registered, explain it in prose rather than creating a new chart. Supplemental chart provenance: source.reference must be an absolute, '
        'credential-free URI. For Google Ads use the actual HTTPS API endpoint; '
        'put query descriptions and fingerprints in source.request. For entities, copy exact campaign identifiers from supplemental_dataset_policy.entities; ad and asset IDs belong in the evidence description. '
        'If a source cannot be identified by a verified URI, do not include it as a supplemental chart dataset.'
    )


def normalize_dataset_references(result):
    """Convert the documented Google Ads endpoint shorthand to its canonical URI."""
    for dataset in result.get('supplemental_datasets', []):
        for row in dataset.get('rows', []):
            source = row.get('source') or {}
            match = re.fullmatch(
                r'Google Ads API (v[0-9]+) (customers/[0-9]+/googleAds:search(?:Stream)?); query fingerprint ([0-9a-f]{64})',
                source.get('reference', ''),
            )
            if match:
                version, endpoint, fingerprint = match.groups()
                request = source.get('request', '')
                annotated = f'{request}; query fingerprint {fingerprint}'
                if len(annotated) <= 1000:
                    source['request'] = annotated
                    source['reference'] = f'https://googleads.googleapis.com/{version}/{endpoint}'
    return result


def discard_out_of_scope_datasets(job, result):
    policy = job['frozen_input'].get('supplemental_dataset_policy')
    if policy is None:
        return result
    starts = {(item['channel'], item['id']): item['start'] for item in policy['entities']}

    def in_scope(dataset, row):
        period = row['period']
        if not any(window['start'] <= period['start'] <= period['end'] <= window['end']
                   for window in policy['periods']):
            return False
        for entity in row['entities']:
            start = starts.get((row['source']['channel'], entity))
            if not start or period['start'] < start or dataset['scope'] not in ('channel', entity):
                return False
        return bool(row['entities'])

    datasets = result.get('supplemental_datasets', [])
    rejected = {dataset['id'] for dataset in datasets
                if dataset['scope'] not in policy['scopes'] or not dataset['rows']
                or not all(in_scope(dataset, row) for row in dataset['rows'])}
    if not rejected:
        return result
    result['supplemental_datasets'] = [dataset for dataset in datasets if dataset['id'] not in rejected]
    for lang in ('en', 'zh'):
        for block in result.get(lang, {}).get('presentation', {}).get('blocks', []):
            if 'dataset_refs' in block:
                block['dataset_refs'] = [ref for ref in block['dataset_refs'] if ref not in rejected]
            if 'charts' in block:
                removed = {chart['id'] for chart in block['charts'] if chart['spec']['dataset_ref'] in rejected}
                block['charts'] = [chart for chart in block['charts'] if chart['id'] not in removed]
                if removed and block.get('html'):
                    block['html'] = re.sub(
                        r"""\bdata-insight-chart\s*=\s*(["'])(.*?)\1""",
                        lambda match: '' if match[2] in removed else match[0],
                        block['html'],
                    )
    return result


def generation_plan(job):
    packet = job['frozen_input']
    if (job.get('_generation_stage') or job.get('mode') != 'analysis'
            or 'translation' in job.get('versions', {}) or packet.get('chat')
            or 'visual_context' not in packet or not packet.get('campaigns')):
        return [('single', None)]
    return [('campaign', name) for name in packet['campaigns']] + [('channel', None)]


def stage_input(job, kind, campaign, completed):
    result = deepcopy(job)
    result['_generation_stage'] = {'kind': kind, 'campaign': campaign}
    sections = result['frozen_input'].get('visual_context', {}).get('sections', [])
    ids = [section['id'] for section in sections]
    if ids and len(set(ids)) == len(ids):
        scope = campaign if kind == 'campaign' else 'channel'
        result['_presentation_contract'] = {'sections': ids, 'scope': scope}
        for language in ('en', 'zh'):
            try:
                presentation = result['output_schema']['properties'][language]['properties']['presentation']['properties']
                presentation['sections']['items']['properties']['id']['enum'] = ids
                block = presentation['blocks']['items']['properties']
                block['section_id']['enum'] = ids
                block['scope']['enum'] = [scope]
            except KeyError:
                # Single-language schemas and older non-visual jobs do not have both branches.
                pass
    if kind == 'channel':
        result['frozen_input']['completed_campaign_reports'] = deepcopy(completed)
    return result


def validate_stage_result(job, result):
    contract = job.get('_presentation_contract')
    if not contract:
        return
    required, scope = contract['sections'], contract['scope']
    for language in ('en', 'zh'):
        if language not in result:
            continue
        presentation = result[language]['presentation']
        if [item.get('id') for item in presentation.get('sections', [])] != required:
            raise ValueError('Generated section IDs do not match the required section order')
        blocks = presentation.get('blocks', [])
        actual = [item.get('section_id') for item in blocks if item.get('scope') == scope]
        if any(item.get('scope') != scope for item in blocks) or any(section not in actual for section in required):
            raise ValueError('Generated scope is missing required section blocks')
        if any(section not in required for section in actual) or [required.index(section) for section in actual] != sorted(required.index(section) for section in actual):
            raise ValueError('Generated section blocks are unknown or out of order')


def merge_reports(channel, campaigns):
    result = deepcopy(channel)
    datasets = result.setdefault('supplemental_datasets', [])
    used_ids = {dataset['id'] for dataset in datasets}
    reserved_ids = used_ids | {
        dataset['id'] for campaign in campaigns
        for dataset in campaign.get('supplemental_datasets', [])
    }
    for index, original in enumerate(campaigns, start=1):
        campaign = deepcopy(original)
        renamed = {}
        for dataset in campaign.get('supplemental_datasets', []):
            dataset_id = dataset['id']
            if dataset_id in renamed:
                raise ValueError('Duplicate supplemental dataset ID within a stage')
            resolved = dataset_id
            suffix = 0
            while resolved in used_ids or (resolved != dataset_id and resolved in reserved_ids):
                suffix += 1
                prefix = f'ai.stage-{index}-{suffix}.'
                resolved = prefix + dataset_id[3:150 - len(prefix) + 3]
            renamed[dataset_id] = resolved
            dataset['id'] = resolved
            used_ids.add(resolved)
            datasets.append(dataset)

        for lang in ('en', 'zh'):
            if lang not in result:
                continue
            for block in campaign[lang]['presentation']['blocks']:
                if 'dataset_refs' in block:
                    block['dataset_refs'] = [renamed.get(ref, ref) for ref in block['dataset_refs']]
                charts = [chart['spec'] for chart in block.get('charts', [])]
                if block.get('chart'):
                    charts.append(block['chart'])
                for chart in charts:
                    ref = chart['dataset_ref']
                    chart['dataset_ref'] = renamed.get(ref, ref)
            result[lang]['presentation']['blocks'].extend(campaign[lang]['presentation']['blocks'])
            result[lang]['campaigns'].extend(campaign[lang]['campaigns'])

    for lang in ('en', 'zh'):
        if lang in result:
            result[lang]['presentation']['styles_per_scope'] = True
    return result
