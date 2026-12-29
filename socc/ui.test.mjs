import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tr,scenarioText} from './public/i18n.js';
import {catalog} from './scenarios.mjs';
test('all static UI labels have Bangla translations',()=>{const html=readFileSync(new URL('./public/index.html',import.meta.url),'utf8');const labels=[...html.matchAll(/data-t="([^"]+)"/g)].map(x=>x[1]);assert.ok(labels.length>40);for(const label of labels){assert.notEqual(tr('bn',label),label,label);assert.equal(tr('en',label),label);}});
test('all 28 catalog titles and symptoms have Bangla translations',()=>{for(const s of catalog){for(const field of ['title','symptom']){assert.notEqual(scenarioText('bn',s,field),s[field]);assert.equal(scenarioText('en',s,field),s[field]);}}});
