import { devNull } from "node:os";

// Tests must never load backend/.env or inherit an application database URL.
process.env.DOTENV_CONFIG_PATH = devNull;
process.env.DATABASE_URL = "";
