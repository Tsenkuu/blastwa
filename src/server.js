require('dotenv').config();

const app = require('./app');
const { getSettings, initDb, dbPath } = require('./db');
const { start: startBaileys } = require('./services/baileys');
const { startRunner } = require('./services/campaignRunner');

const port = Number(process.env.PORT || 3000);

initDb();
startRunner();

if (getSettings().wa_mode === 'baileys') {
  startBaileys().catch((error) => {
    console.error(`Baileys gagal start: ${error.message}`);
  });
}

app.listen(port, () => {
  console.log(`WA Broadcast Manager berjalan di http://localhost:${port}`);
  console.log(`Database: ${dbPath}`);
});
