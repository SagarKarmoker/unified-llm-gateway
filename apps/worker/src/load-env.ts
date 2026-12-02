import { config } from 'dotenv';

// Imported first so every module sees a populated process.env.
config({ path: ['.env', '../../.env'] });
