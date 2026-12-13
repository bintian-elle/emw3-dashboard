import { googleAdsReader } from "../google-ads-creatives.mjs";

const id = process.argv[2];
if (!/^[A-Za-z0-9_-]{11}$/.test(id ?? "")) throw new Error("Invalid YouTube video ID");

const isBiceek = name => /\bbiceek\b/i.test(name ?? "");
const accountQuery = "SELECT customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager FROM customer LIMIT 1";
const finite = value => value != null && value !== "" && Number.isFinite(Number(value));

function metric(rows, name, scale = 1) {
  const values = rows.map(row => row.metrics?.[name]).filter(finite);
  return values.length ? values.reduce((sum, value) => sum + Number(value), 0) / scale : null;
}

async function performance(env) {
  let search = await googleAdsReader(env);
  let account = (await search(accountQuery))[0]?.customer;
  if (!isBiceek(account?.descriptiveName)) {
    if (!account?.manager) return null;
    const children = await search("SELECT customer_client.id, customer_client.descriptive_name FROM customer_client WHERE customer_client.manager = FALSE");
    const matches = children.map(row => row.customerClient).filter(child => isBiceek(child?.descriptiveName) && /^\d+$/.test(child?.id));
    if (matches.length !== 1) return null;
    search = await googleAdsReader({
      ...env, GOOGLE_ADS_LOGIN_CUSTOMER_ID: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || env.GOOGLE_ADS_CUSTOMER_ID,
      GOOGLE_ADS_CUSTOMER_ID: matches[0].id,
    });
    account = (await search(accountQuery))[0]?.customer;
  }
  if (!isBiceek(account?.descriptiveName) || !/^[A-Z]{3}$/.test(account.currencyCode ?? "")) return null;
  const matches = await search(`SELECT asset.resource_name FROM asset WHERE asset.type = 'YOUTUBE_VIDEO' AND asset.youtube_video_asset.youtube_video_id = '${id}'`);
  const assets = [...new Set(matches.map(row => row.asset?.resourceName).filter(value => /^customers\/\d+\/assets\/\d+$/.test(value)))];
  if (!assets.length) return null;

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: account.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const date = offset => new Date(Date.parse(today) - offset * 86400000).toISOString().slice(0, 10);
  const start = date(30), end = date(1);
  const filter = `FROM asset_group_asset WHERE asset_group_asset.asset IN (${assets.map(asset => `'${asset}'`).join(", ")}) AND segments.date BETWEEN '${start}' AND '${end}'`;
  const results = await search(`SELECT metrics.impressions, metrics.cost_micros ${filter}`);
  if (!results.length) return null;
  // A conversion is only a purchase if the API can filter its actual action category.
  const purchases = await search(`SELECT metrics.conversions, metrics.conversions_value ${filter} AND segments.conversion_action_category = 'PURCHASE'`).catch(() => []);
  return { start, end, currency: account.currencyCode, impressions: metric(results, "impressions"), spend: metric(results, "costMicros", 1e6),
    purchases: metric(purchases, "conversions"), purchaseValue: metric(purchases, "conversionsValue") };
}

try {
  if (process.env.SCRIPT_LAB_GOOGLE_ADS_ENV) process.loadEnvFile(process.env.SCRIPT_LAB_GOOGLE_ADS_ENV);
  const configured = [...new Set((process.env.SCRIPT_LAB_BICEEK_GOOGLE_ADS_CUSTOMER_IDS ?? "")
    .split(",").map(value => value.trim()).filter(value => /^\d+$/.test(value)))];
  const results = (await Promise.all((configured.length ? configured : [process.env.GOOGLE_ADS_CUSTOMER_ID])
    .map(customer => performance({ ...process.env, GOOGLE_ADS_CUSTOMER_ID: customer })))).filter(Boolean);
  const first = results[0];
  if (!first || !results.every(item => item.currency === first.currency && item.start === first.start && item.end === first.end)) {
    console.log("null");
  } else {
    for (const key of ["impressions", "spend", "purchases", "purchaseValue"]) {
      first[key] = results.every(item => item[key] != null) ? results.reduce((sum, item) => sum + item[key], 0) : null;
    }
    console.log(JSON.stringify(first));
  }
} catch {
  console.error("Biceek Google Ads performance unavailable");
  console.log("null");
}
