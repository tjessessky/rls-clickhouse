/**
 * SQL Query Rewriter
 * Rewrites queries to enforce row-level security on rls_protected schema
 */

const RLS_SCHEMA = 'rls_protected';

/**
 * Extract Metabase user ID from query comments
 * Format: -- Metabase:: userID: 1 queryType: native queryHash: ...
 * @param {string} query - The SQL query with comments
 * @returns {number|null} - The user ID or null if not found
 */
export function extractMetabaseUserId(query) {
  const match = query.match(/--\s*Metabase::\s*userID:\s*(\d+)/i);
  if (match) {
    return parseInt(match[1], 10);
  }
  return null;
}

/**
 * Check if a query contains references to the rls_protected schema
 * @param {string} query - SQL query
 * @returns {boolean}
 */
export function hasRlsProtectedTables(query) {
  const pattern = new RegExp(`\\b${RLS_SCHEMA}\\.\\w+`, 'i');
  return pattern.test(query);
}

/**
 * Rewrite query using regex-based approach
 *
 * This handles the pattern: rls_protected.table_name [AS] [alias]
 * And converts it to: (SELECT * FROM rls_protected.table_name WHERE has(allowed_user_ids, userId)) AS alias
 *
 * @param {string} query - Original SQL query
 * @param {number} userId - User ID for RLS filter
 * @returns {string} - Rewritten query
 */
function rewriteWithRegex(query, userId) {
  // This regex matches rls_protected.table_name followed by optional whitespace and optional alias
  // It handles these cases:
  //   rls_protected.orders
  //   rls_protected.orders o
  //   rls_protected.orders AS o
  //   rls_protected.orders as orders_alias
  //
  // The regex uses a negative lookahead to stop before SQL keywords (ON, WHERE, JOIN, etc.)
  // so it doesn't capture those as aliases

  const sqlKeywords = [
    'ON', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'FULL',
    'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'UNION', 'EXCEPT', 'INTERSECT',
    'AND', 'OR', 'SET', 'VALUES', 'INTO', 'FROM', 'PREWHERE', 'FINAL', 'SAMPLE',
    'ARRAY', 'GLOBAL', 'ANY', 'ALL', 'ASOF', 'ANTI', 'SEMI', 'USING'
  ].join('|');

  // Pattern explanation:
  // \b${RLS_SCHEMA}\. - matches "rls_protected." as a word boundary
  // (\w+) - captures the table name (group 1)
  // (?:\s+(?:AS\s+)?(\w+))? - optionally captures alias (group 2):
  //   \s+ - one or more whitespace
  //   (?:AS\s+)? - optional "AS " keyword
  //   (\w+) - the alias (captured)
  //
  // But we need to NOT capture SQL keywords as aliases

  const tablePattern = new RegExp(
    `\\b${RLS_SCHEMA}\\.(\\w+)` +           // schema.table
    `(?:\\s+(?:AS\\s+)?(\\w+))?`,             // optional [AS] alias
    'gi'
  );

  let result = query;
  const replacements = [];

  // First pass: find all matches and their positions
  let match;
  while ((match = tablePattern.exec(query)) !== null) {
    const fullMatch = match[0];
    const tableName = match[1];
    let alias = match[2];

    // Check if the captured "alias" is actually a SQL keyword
    if (alias && new RegExp(`^(${sqlKeywords})$`, 'i').test(alias)) {
      // It's a keyword, not an alias - re-match without the alias
      const shorterMatch = fullMatch.replace(new RegExp(`\\s+(?:AS\\s+)?${alias}$`, 'i'), '');
      alias = null;
      replacements.push({
        original: shorterMatch,
        tableName,
        alias: tableName,
        index: match.index,
      });
    } else {
      replacements.push({
        original: fullMatch,
        tableName,
        alias: alias || tableName,
        index: match.index,
      });
    }
  }

  // Second pass: replace from end to start (to preserve indices)
  for (let i = replacements.length - 1; i >= 0; i--) {
    const r = replacements[i];
    const replacement = `(SELECT * FROM ${RLS_SCHEMA}.${r.tableName} WHERE has(allowed_user_ids, ${userId})) AS ${r.alias}`;

    // Find the exact position and replace
    const before = result.substring(0, r.index);
    const after = result.substring(r.index + r.original.length);
    result = before + replacement + after;
  }

  return result;
}

/**
 * Main entry point: Rewrite a query to enforce RLS
 * @param {string} originalQuery - The original SQL query
 * @returns {{query: string, userId: number|null, wasRewritten: boolean}}
 */
export function rewriteQuery(originalQuery) {
  // Extract user ID from Metabase comment
  const userId = extractMetabaseUserId(originalQuery);

  // If no RLS tables, pass through unchanged
  if (!hasRlsProtectedTables(originalQuery)) {
    return {
      query: originalQuery,
      userId,
      wasRewritten: false,
    };
  }

  // If we have RLS tables but no user ID, reject for safety
  if (userId === null) {
    throw new Error('Query references rls_protected tables but no Metabase userID found in query comments');
  }

  // Rewrite using regex (simple and reliable for this use case)
  const rewrittenQuery = rewriteWithRegex(originalQuery, userId);

  return {
    query: rewrittenQuery,
    userId,
    wasRewritten: true,
  };
}

export default {
  rewriteQuery,
  extractMetabaseUserId,
  hasRlsProtectedTables,
};
