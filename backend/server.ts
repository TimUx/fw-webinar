import { config, getConfigProblem } from './config.ts';

const problem = getConfigProblem();
if (problem) {
  console.error(`❌ Start abgebrochen: ${problem}`);
  console.error('   Bitte einen zufälligen Wert setzen, z. B. erzeugt mit: openssl rand -hex 32');
  process.exit(1);
}

// Loaded afterwards, because this already opens the database
const { createApp } = await import('./app.ts');
const { logAudit } = await import('./audit.ts');
const { closeDatabase } = await import('./db.ts');
const { importPresentation } = await import('./importer.ts');
const { startJobs, stopJobs } = await import('./jobs.ts');
const { importLegacyData } = await import('./legacy.ts');
const { sendQueuedMail } = await import('./mail.ts');
const { syncNarration } = await import('./narration.ts');
const { deleteExpiredResults } = await import('./results.ts');

importLegacyData();

function applyRetention() {
  const deleted = deleteExpiredResults();
  if (deleted > 0) logAudit('RESULT_EXPIRED', 'system', `${deleted} Ergebnisse nach Ablauf der Frist gelöscht`);
}

const server = createApp().listen(config.port, () => {
  console.log(`🚀 Webinar-Plattform läuft auf Port ${config.port}`);
  logAudit('SYSTEM', 'system', 'Server gestartet');
  startJobs({ import: importPresentation, mail: sendQueuedMail });
  syncNarration();
  applyRetention();
  setInterval(applyRetention, 24 * 3_600_000).unref();
});

function shutDown(signal: string) {
  console.log(`${signal} empfangen, Server wird beendet`);
  // Running jobs are stored and start again next time
  stopJobs();
  setTimeout(() => process.exit(0), 8000).unref();
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
  server.closeIdleConnections();
}
process.once('SIGTERM', () => shutDown('SIGTERM'));
process.once('SIGINT', () => shutDown('SIGINT'));
