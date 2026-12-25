// Keeps the sealed test gateway up, so a real browser can check the seal against it.
import { startSealedGateway } from './sealedTestGateway.js';

await startSealedGateway({ port: Number(process.env.PORT), origin: process.env.ORIGIN });
