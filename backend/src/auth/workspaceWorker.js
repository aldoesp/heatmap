import { createServer } from 'node:http';
import app from '../workspaceApp.js';
import { getDb } from '../database/db.js';
import { startRasterScheduler } from '../services/rasterScheduler.js';

getDb();
if (process.env.RASTER_SCHEDULER !== 'off') startRasterScheduler();
const server = createServer(app);
process.once('disconnect', () => process.exit());
server.listen(process.env.WORKSPACE_SOCKET, () => process.send('ready'));
