import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { createInitialSeedState } from '../apps/api/src/store.ts';

test('ranked guidance excludes foreign and revoked articles before ranking or recording provenance', () => {
  const [source] = createInitialSeedState().knowledgeArticles;
  const rows = [{...source,id:'foreign',sbuId:'other'}, {...source,id:'revoked',isApproved:false},
    {...source,id:'local',sbuId:'unit'}, {...source,id:'global',category:'general',tags:['imap']}];
  const evaluate = (sbuId?:string) => new DeterministicMockAIOrchestrator().evaluateTicket({
    sbuCode:'test',sbuId,categorySlug:source.category,title:'Outlook IMAP',description:'Setup',knowledgeBase:rows,
  }).matchedArticles;
  assert.deepEqual(evaluate('unit').map(article=>article.id),['local','global']);
  assert.deepEqual(evaluate().map(article=>article.id),['global']);
  assert.equal(evaluate('unit')[0].updatedAt,source.updatedAt);
});
