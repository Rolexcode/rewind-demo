import {readFileSync} from "node:fs";
export function totalBalance(dbPath){const db=JSON.parse(readFileSync(dbPath,"utf8"));let total=0;for(const row of db.rows){if(row.amount_cents!=null)total+=row.amount_cents;else if(row.amount!=null)total+=row.amount;}return total;}
