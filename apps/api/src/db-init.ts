import { openDatabase } from "./db.js";

const db = openDatabase();
db.close();
console.log("Development database is initialized.");
