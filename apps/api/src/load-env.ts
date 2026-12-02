import { config } from 'dotenv';

// Imported first by main.ts so every module sees a populated process.env.
config({ path: ['.env', '../../.env'] });
