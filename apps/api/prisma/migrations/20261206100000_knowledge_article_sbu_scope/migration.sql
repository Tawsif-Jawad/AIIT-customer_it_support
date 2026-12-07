-- Step 3: explicit business-unit scope for knowledge articles.
-- Additive and backward compatible: existing rows get an empty array, which means organisation-wide,
-- and `sbu:<code or id>` tags keep working. Retrieval treats the union of both as the article's scope.
ALTER TABLE "KnowledgeArticle" ADD COLUMN "sbuScope" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
