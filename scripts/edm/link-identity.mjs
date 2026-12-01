// Keep each Klaviyo variation's native unique count at the grain returned by the API.
export async function ensureLinkIdentity(db) {
  const existing = await db.query("select to_regclass('public.uq_email_link_daily_variation') as name");
  if (existing.rows[0].name) return;
  await db.query('BEGIN');
  try {
    await db.query(`
      CREATE UNIQUE INDEX uq_email_link_daily_variation
      ON public.fact_email_link_daily
      (source_type, source_message_id, date, link_url, (coalesce(variation_id, '')));
      ALTER TABLE public.fact_email_link_daily
      DROP CONSTRAINT IF EXISTS fact_email_link_daily_source_type_source_message_id_date_li_key;
      DROP INDEX IF EXISTS public.uq_email_link_daily;
    `);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
