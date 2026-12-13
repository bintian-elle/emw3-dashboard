#!/usr/bin/env python3
"""Merge the retired internal Biceek workspace into the shared Script Lab DB."""
import argparse
import json
import subprocess

SOURCE = "emw3_script_lab_internal"
TARGET = "emw3_script_lab"
PROJECT = "biceek"


def query(database, sql):
    return subprocess.check_output(
        ["sudo", "-n", "-u", "postgres", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-d", database],
        input=sql, text=True, timeout=45,
    ).strip()


def source_records(table, predicate):
    return json.loads(query(SOURCE, f"SELECT coalesce(jsonb_agg(t), '[]') FROM script_lab.{table} t WHERE {predicate};"))


def recordset(table, rows):
    data = json.dumps(rows, ensure_ascii=False).encode().hex()
    return f"jsonb_populate_recordset(NULL::script_lab.{table}, convert_from(decode('{data}','hex'),'UTF8')::jsonb)"


def insert(table, rows, conflict="DO NOTHING"):
    return f"""WITH imported_{table} AS (
        INSERT INTO script_lab.{table} SELECT * FROM {recordset(table, rows)}
        ON CONFLICT {conflict} RETURNING 1
    ) SELECT '{table}: ' || count(*) FROM imported_{table};"""


def append_audit(table, columns, timestamp, rows):
    return f"""WITH imported_{table} AS (
        INSERT INTO script_lab.{table} ({columns})
        SELECT {', '.join('incoming.' + name for name in columns.split(', '))}
        FROM {recordset(table, rows)} incoming
        WHERE NOT EXISTS (
            SELECT 1 FROM script_lab.{table} existing
            WHERE to_jsonb(existing) - 'id' = to_jsonb(incoming) - 'id'
        )
        ORDER BY incoming.{timestamp}, incoming.id
        RETURNING 1
    ) SELECT '{table}: ' || count(*) FROM imported_{table};"""


def statements():
    pending = query(SOURCE, f"""
      SELECT (SELECT count(*) FROM script_lab.video_jobs WHERE project_slug='{PROJECT}' AND status IN ('queued','running','grok_pending'))
           + (SELECT count(*) FROM script_lab.script_jobs WHERE status='pending');
    """)
    if pending != "0":
        raise SystemExit(f"{pending} active records in the retired workspace; finish them before merging.")

    yield insert("rule_dimensions", source_records("rule_dimensions", "true"))
    rules = source_records("rules", "project_slug='biceek'")
    yield insert("rules", rules, """(project_slug,dimension,code) DO UPDATE
      SET label=excluded.label,label_en=excluded.label_en,notes=excluded.notes,
          enabled=excluded.enabled,sort_order=excluded.sort_order,revision=excluded.revision,
          status=excluded.status,default_selected=excluded.default_selected,fields=excluded.fields,archived=excluded.archived
      WHERE excluded.revision > rules.revision""")
    yield insert("baseline_scripts", source_records("baseline_scripts", "project_slug='biceek'"))
    yield insert("video_jobs", source_records("video_jobs", "project_slug='biceek'"))
    yield insert("script_jobs", source_records("script_jobs", "params->>'project_id'='biceek'"))
    yield insert("video_examples", source_records("video_examples", "project_slug='biceek'"), """(project_slug,video_id) DO UPDATE
      SET details=excluded.details, analysis_status=excluded.analysis_status, analysis_error=excluded.analysis_error
      WHERE excluded.analysis_status='completed' AND excluded.details ? 'analysis'
        AND NOT video_examples.details ? 'analysis'""")
    yield insert("persona_examples", source_records("persona_examples", "id='ellie-brooks'"), """(id) DO UPDATE
      SET profile=excluded.profile WHERE persona_examples.profile IS DISTINCT FROM excluded.profile""")
    yield insert("instagram_topics", source_records("instagram_topics", "true"))
    trends = source_records("trend_references", "item->>'source'='instagram'")
    for row in trends:
        # The old internal collector used a different ID for the original topic.
        if row["id"].startswith("instagram:bikecommuting:"):
            row["id"] = "instagram:" + row["id"].rsplit(":", 1)[-1]
            row["item"]["id"] = row["id"]
    yield insert("trend_references", trends, """(id) DO UPDATE
      SET item=trend_references.item || jsonb_strip_nulls(jsonb_build_object(
         'analysisBasis', excluded.item->'analysisBasis', 'videoAnalysis', excluded.item->'videoAnalysis',
         'hook', excluded.item->'hook', 'takeaway', excluded.item->'takeaway', 'evidence', excluded.item->'evidence'))
      WHERE excluded.item ? 'videoAnalysis' AND NOT trend_references.item ? 'videoAnalysis'""")
    yield append_audit("script_reviews",
                       "project_slug, batch_id, script_id, script_revision, decision, note, actor_scope, actor_email, reviewed_at",
                       "reviewed_at", source_records("script_reviews", "project_slug='biceek'"))
    yield append_audit("rule_history",
                       "project_slug, rule_id, action, actor_scope, actor_email, before_rule, after_rule, changed_at",
                       "changed_at", source_records("rule_history", "project_slug='biceek'"))
    version = int(query(SOURCE, "SELECT version FROM script_lab.rule_library_versions WHERE project_slug='biceek';"))
    yield f"""UPDATE script_lab.rule_library_versions SET version=greatest(version,{version + 1})
              WHERE project_slug='biceek';"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Commit the merge instead of rolling back")
    args = parser.parse_args()
    transaction = "\n".join(["BEGIN;", *statements(), "COMMIT;" if args.apply else "ROLLBACK;"])
    print(query(TARGET, transaction))


if __name__ == "__main__":
    main()
