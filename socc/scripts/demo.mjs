import {createSoccClient} from './integration-client.mjs';
import {readFileSync} from 'node:fs';
const token=process.env.SOCC_TOKEN||readFileSync(new URL('../data/integration-token',import.meta.url),'utf8').trim();const c=createSoccClient({base:process.env.SOCC_BASE_URL||'http://127.0.0.1:7070',token});
console.log(JSON.stringify({note:'Read-only connector demonstration; not AIIT and not AI evaluation',observations:await c.observations(),probes:await c.probes()},null,2));
