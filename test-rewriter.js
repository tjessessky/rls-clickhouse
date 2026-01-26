/**
 * Simple test script to verify the query rewriter works correctly
 * Run with: node test-rewriter.js
 */

import { rewriteQuery, extractMetabaseUserId, hasRlsProtectedTables } from './src/rewriter.js';

const testCases = [
  {
    name: 'Simple query with rls_protected table',
    query: `-- Metabase:: userID: 1 queryType: native queryHash: abc123
SELECT * FROM rls_protected.orders LIMIT 10`,
    expectRewrite: true,
  },
  {
    name: 'Query without rls_protected (should pass through)',
    query: `-- Metabase:: userID: 1 queryType: native queryHash: abc123
SELECT * FROM public.products LIMIT 10`,
    expectRewrite: false,
  },
  {
    name: 'JOIN with rls_protected tables',
    query: `-- Metabase:: userID: 5 queryType: native queryHash: abc123
SELECT o.*, c.name
FROM rls_protected.orders o
JOIN rls_protected.customers c ON o.customer_id = c.id`,
    expectRewrite: true,
  },
  {
    name: 'Mixed schemas (only rls_protected filtered)',
    query: `-- Metabase:: userID: 42 queryType: native queryHash: abc123
SELECT o.*, p.name
FROM rls_protected.orders o
JOIN public.products p ON o.product_id = p.id`,
    expectRewrite: true,
  },
  {
    name: 'Query with alias',
    query: `-- Metabase:: userID: 10 queryType: native queryHash: abc123
SELECT * FROM rls_protected.sensitive_data AS sd WHERE sd.amount > 100`,
    expectRewrite: true,
  },
  {
    name: 'No Metabase comment with rls_protected (should error)',
    query: `SELECT * FROM rls_protected.orders LIMIT 10`,
    expectError: true,
  },
];

console.log('Testing Query Rewriter\n');
console.log('='.repeat(80));

for (const tc of testCases) {
  console.log(`\nTest: ${tc.name}`);
  console.log('-'.repeat(80));
  console.log('Input:');
  console.log(tc.query);
  console.log('');

  try {
    const result = rewriteQuery(tc.query);

    if (tc.expectError) {
      console.log('❌ FAILED: Expected error but got result');
    } else {
      console.log(`User ID: ${result.userId}`);
      console.log(`Was rewritten: ${result.wasRewritten}`);
      console.log('');
      console.log('Output:');
      console.log(result.query);

      if (result.wasRewritten === tc.expectRewrite) {
        console.log('\n✅ PASSED');
      } else {
        console.log(`\n❌ FAILED: Expected wasRewritten=${tc.expectRewrite}`);
      }
    }
  } catch (error) {
    if (tc.expectError) {
      console.log(`✅ PASSED (expected error): ${error.message}`);
    } else {
      console.log(`❌ FAILED with error: ${error.message}`);
    }
  }

  console.log('='.repeat(80));
}
