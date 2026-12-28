import { readFileSync } from "node:fs";
export function totalBalance(dbPath){const db=JSON.parse(readFileSync(dbPath,"utf8"));let t=0;for(const r of db.rows){t+=r.amount!=null?r.amount:(r.amount_cents??0);}return t;}
