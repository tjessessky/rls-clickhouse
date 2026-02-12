#!/usr/bin/env node

/**
 * ClickHouse Query to PDF Table
 *
 * Executes a ClickHouse SQL query and generates a PDF containing the results
 * formatted as a table.
 *
 * Usage:
 *   node scripts/query-to-pdf.js --query "SELECT * FROM my_table LIMIT 100" --output report.pdf
 *   node scripts/query-to-pdf.js --query-file query.sql --output report.pdf
 *   node scripts/query-to-pdf.js --query "SELECT 1" --title "My Report"
 *
 * Environment variables for ClickHouse connection:
 *   CLICKHOUSE_HOST     (default: localhost)
 *   CLICKHOUSE_PORT     (default: 8123)
 *   CLICKHOUSE_USER     (default: default)
 *   CLICKHOUSE_PASSWORD (default: empty)
 *   CLICKHOUSE_DATABASE (default: default)
 */

import fs from 'fs';
import PDFDocument from 'pdfkit';
import { ClickHouseClient } from '../src/client.js';

// -- CLI argument parsing --

function parseArgs() {
  const args = process.argv.slice(2);
  const parsed = {};

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--query':
      case '-q':
        parsed.query = args[++i];
        break;
      case '--query-file':
      case '-f':
        parsed.queryFile = args[++i];
        break;
      case '--output':
      case '-o':
        parsed.output = args[++i];
        break;
      case '--title':
      case '-t':
        parsed.title = args[++i];
        break;
      case '--landscape':
      case '-l':
        parsed.landscape = true;
        break;
      case '--help':
      case '-h':
        printUsage();
        process.exit(0);
        break;
      default:
        console.error(`Unknown argument: ${args[i]}`);
        printUsage();
        process.exit(1);
    }
  }

  return parsed;
}

function printUsage() {
  console.log(`
Usage: node scripts/query-to-pdf.js [options]

Options:
  --query, -q        SQL query to execute
  --query-file, -f   Path to a file containing the SQL query
  --output, -o       Output PDF file path (default: output.pdf)
  --title, -t        Title displayed at the top of the PDF
  --landscape, -l    Use landscape orientation
  --help, -h         Show this help message

Environment variables:
  CLICKHOUSE_HOST     ClickHouse host (default: localhost)
  CLICKHOUSE_PORT     ClickHouse port (default: 8123)
  CLICKHOUSE_USER     ClickHouse user (default: default)
  CLICKHOUSE_PASSWORD ClickHouse password (default: empty)
  CLICKHOUSE_DATABASE ClickHouse database (default: default)

Examples:
  node scripts/query-to-pdf.js -q "SELECT * FROM system.databases" -o databases.pdf
  node scripts/query-to-pdf.js -f my_query.sql -o report.pdf --title "Monthly Report" --landscape
`);
}

// -- ClickHouse query execution --

async function executeQuery(query) {
  const client = new ClickHouseClient({
    host: process.env.CLICKHOUSE_HOST || 'localhost',
    port: parseInt(process.env.CLICKHOUSE_PORT || '8123', 10),
    user: process.env.CLICKHOUSE_USER || 'default',
    password: process.env.CLICKHOUSE_PASSWORD || '',
    database: process.env.CLICKHOUSE_DATABASE || 'default',
  });

  // Request JSON format from ClickHouse
  const result = await client.query(query, {
    params: { default_format: 'JSON' },
  });

  if (result.status !== 200) {
    const errorText = result.body.toString('utf-8');
    throw new Error(`ClickHouse query failed (HTTP ${result.status}): ${errorText}`);
  }

  const json = JSON.parse(result.body.toString('utf-8'));
  return {
    columns: json.meta.map(col => col.name),
    types: json.meta.map(col => col.type),
    rows: json.data,
    rowCount: json.rows,
    statistics: json.statistics,
  };
}

// -- PDF table generation --

const FONT_SIZE_HEADER = 9;
const FONT_SIZE_CELL = 8;
const CELL_PADDING = 4;
const HEADER_BG = '#3c3c3c';
const HEADER_TEXT = '#ffffff';
const ALT_ROW_BG = '#f5f5f5';
const BORDER_COLOR = '#cccccc';
const MIN_COL_WIDTH = 40;
const MAX_COL_WIDTH = 250;

/**
 * Measure the width needed for a column based on header and sample data.
 */
function measureColumnWidths(doc, columns, rows) {
  const widths = columns.map(col => {
    doc.font('Helvetica-Bold').fontSize(FONT_SIZE_HEADER);
    return doc.widthOfString(col) + CELL_PADDING * 2;
  });

  // Sample up to 50 rows to determine column widths
  const sampleRows = rows.slice(0, 50);
  doc.font('Helvetica').fontSize(FONT_SIZE_CELL);

  for (const row of sampleRows) {
    for (let i = 0; i < columns.length; i++) {
      const value = formatCellValue(row[columns[i]]);
      const textWidth = doc.widthOfString(value) + CELL_PADDING * 2;
      widths[i] = Math.max(widths[i], textWidth);
    }
  }

  // Clamp widths
  return widths.map(w => Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, w)));
}

/**
 * Scale column widths to fit the available page width.
 */
function fitColumnsToPage(widths, availableWidth) {
  const totalWidth = widths.reduce((sum, w) => sum + w, 0);
  if (totalWidth <= availableWidth) {
    return widths;
  }
  const scale = availableWidth / totalWidth;
  return widths.map(w => Math.max(MIN_COL_WIDTH, Math.floor(w * scale)));
}

function formatCellValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * Measure the height of a row by computing wrapped text height for each cell.
 */
function measureRowHeight(doc, columns, row, colWidths, fontSize) {
  let maxHeight = fontSize + CELL_PADDING * 2;
  doc.fontSize(fontSize);

  for (let i = 0; i < columns.length; i++) {
    const value = formatCellValue(row[columns[i]]);
    const textWidth = colWidths[i] - CELL_PADDING * 2;
    const height = doc.heightOfString(value, { width: Math.max(textWidth, 10) }) + CELL_PADDING * 2;
    maxHeight = Math.max(maxHeight, height);
  }

  return maxHeight;
}

/**
 * Draw a single row of the table (header or data).
 */
function drawRow(doc, x, y, columns, row, colWidths, rowHeight, options = {}) {
  const { isHeader, isAlt } = options;

  // Row background
  const totalWidth = colWidths.reduce((sum, w) => sum + w, 0);
  if (isHeader) {
    doc.rect(x, y, totalWidth, rowHeight).fill(HEADER_BG);
  } else if (isAlt) {
    doc.rect(x, y, totalWidth, rowHeight).fill(ALT_ROW_BG);
  }

  // Cell borders and text
  let cellX = x;
  for (let i = 0; i < columns.length; i++) {
    // Border
    doc.rect(cellX, y, colWidths[i], rowHeight).stroke(BORDER_COLOR);

    // Text
    const value = formatCellValue(isHeader ? columns[i] : row[columns[i]]);
    if (isHeader) {
      doc.font('Helvetica-Bold').fontSize(FONT_SIZE_HEADER).fillColor(HEADER_TEXT);
    } else {
      doc.font('Helvetica').fontSize(FONT_SIZE_CELL).fillColor('#000000');
    }

    doc.text(value, cellX + CELL_PADDING, y + CELL_PADDING, {
      width: colWidths[i] - CELL_PADDING * 2,
      height: rowHeight - CELL_PADDING * 2,
      ellipsis: true,
    });

    cellX += colWidths[i];
  }

  // Reset fill color
  doc.fillColor('#000000');
}

function generatePdf(outputPath, queryResult, options = {}) {
  const { title, landscape, query } = options;
  const { columns, rows, rowCount, statistics } = queryResult;

  const doc = new PDFDocument({
    size: 'A4',
    layout: landscape ? 'landscape' : 'portrait',
    margins: { top: 50, bottom: 50, left: 40, right: 40 },
    bufferPages: true,
  });

  const stream = fs.createWriteStream(outputPath);
  doc.pipe(stream);

  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const startX = doc.page.margins.left;
  const pageBottom = doc.page.height - doc.page.margins.bottom;

  // -- Title --
  if (title) {
    doc.font('Helvetica-Bold').fontSize(16).text(title, { align: 'center' });
    doc.moveDown(0.3);
  }

  // -- Query text --
  if (query) {
    doc.font('Courier').fontSize(7).fillColor('#666666');
    const displayQuery = query.length > 300 ? query.slice(0, 297) + '...' : query;
    doc.text(displayQuery, { align: 'left' });
    doc.fillColor('#000000');
    doc.moveDown(0.3);
  }

  // -- Row count summary --
  doc.font('Helvetica').fontSize(8).fillColor('#888888');
  let summary = `${rowCount} row${rowCount !== 1 ? 's' : ''}`;
  if (statistics) {
    summary += ` | ${statistics.elapsed.toFixed(3)}s`;
  }
  doc.text(summary, { align: 'left' });
  doc.fillColor('#000000');
  doc.moveDown(0.5);

  if (columns.length === 0 || rows.length === 0) {
    doc.font('Helvetica').fontSize(10).text('No results.');
    doc.end();
    return new Promise((resolve, reject) => {
      stream.on('finish', resolve);
      stream.on('error', reject);
    });
  }

  // -- Compute column widths --
  let colWidths = measureColumnWidths(doc, columns, rows);
  colWidths = fitColumnsToPage(colWidths, pageWidth);

  // -- Draw table --
  let y = doc.y;

  // Draw header
  const headerHeight = measureRowHeight(doc, columns, null, colWidths, FONT_SIZE_HEADER);
  const headerY = y;
  drawRow(doc, startX, y, columns, null, colWidths, headerHeight, { isHeader: true });
  y += headerHeight;

  // Draw data rows
  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx];
    doc.font('Helvetica').fontSize(FONT_SIZE_CELL);
    const rowHeight = measureRowHeight(doc, columns, row, colWidths, FONT_SIZE_CELL);

    // Check if we need a new page
    if (y + rowHeight > pageBottom) {
      doc.addPage();
      y = doc.page.margins.top;

      // Re-draw header on new page
      drawRow(doc, startX, y, columns, null, colWidths, headerHeight, { isHeader: true });
      y += headerHeight;
    }

    drawRow(doc, startX, y, columns, row, colWidths, rowHeight, {
      isAlt: rowIdx % 2 === 1,
    });
    y += rowHeight;
  }

  // -- Page numbers --
  const totalPages = doc.bufferedPageRange().count;
  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(i);
    doc.font('Helvetica').fontSize(7).fillColor('#aaaaaa');
    doc.text(
      `Page ${i + 1} of ${totalPages}`,
      doc.page.margins.left,
      doc.page.height - doc.page.margins.bottom + 10,
      { align: 'center', width: pageWidth }
    );
  }

  doc.end();

  return new Promise((resolve, reject) => {
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

// -- Main --

async function main() {
  const args = parseArgs();

  // Resolve query
  let query = args.query;
  if (!query && args.queryFile) {
    query = fs.readFileSync(args.queryFile, 'utf-8').trim();
  }
  if (!query) {
    console.error('Error: No query provided. Use --query or --query-file.');
    printUsage();
    process.exit(1);
  }

  const output = args.output || 'output.pdf';
  const title = args.title || null;
  const landscape = args.landscape || false;

  console.log(`Executing query against ClickHouse...`);
  const result = await executeQuery(query);
  console.log(`Received ${result.rowCount} row(s), ${result.columns.length} column(s).`);

  console.log(`Generating PDF: ${output}`);
  await generatePdf(output, result, { title, landscape, query });
  console.log(`Done. PDF saved to ${output}`);
}

main().catch(err => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
