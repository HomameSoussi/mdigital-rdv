// Daily keep-alive (Vercel Cron): a free Supabase project pauses after ~7 days without database activity.
// Harmless read of the public config. Can be removed once the project is on a paid Supabase plan.
const SB_URL = 'https://xyckgatnleldpurkhkxa.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh5Y2tnYXRubGVsZHB1cmtoa3hhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwMjAsImV4cCI6MjExMTgwMTAyMH0.RRTo8PHisG4PJouCrIUOKP_2mvqRSENSUxCVRPV7B6c';
module.exports = async (req, res) => {
  try {
    const r = await fetch(SB_URL + '/rest/v1/rpc/rdv_public_config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY },
      body: '{}'
    });
    res.status(r.ok ? 200 : 502).json({ ok: r.ok, at: new Date().toISOString() });
  } catch (e) {
    res.status(502).json({ ok: false });
  }
};
