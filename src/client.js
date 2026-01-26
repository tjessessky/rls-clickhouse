/**
 * ClickHouse HTTP Client
 * Forwards requests to the actual ClickHouse server
 */

export class ClickHouseClient {
  constructor(config) {
    this.host = config.host || 'localhost';
    this.port = config.port || 8123;
    this.baseUrl = `http://${this.host}:${this.port}`;
  }

  /**
   * Forward a query to ClickHouse
   * @param {string} query - The SQL query to execute
   * @param {object} options - Additional options (headers, params)
   * @returns {Promise<{status: number, headers: object, body: string}>}
   */
  async query(query, options = {}) {
    const url = new URL(this.baseUrl);

    // Forward any query parameters (like default_format, etc.)
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        url.searchParams.set(key, value);
      }
    }

    const headers = {
      'Content-Type': 'text/plain',
      ...options.headers,
    };

    // Remove hop-by-hop headers that shouldn't be forwarded
    delete headers['host'];
    delete headers['connection'];
    delete headers['transfer-encoding'];

    try {
      const response = await fetch(url.toString(), {
        method: 'POST',
        headers,
        body: query,
      });

      const body = await response.text();

      // Extract relevant response headers
      const responseHeaders = {};
      for (const [key, value] of response.headers.entries()) {
        // Skip hop-by-hop headers
        if (!['connection', 'transfer-encoding', 'keep-alive'].includes(key.toLowerCase())) {
          responseHeaders[key] = value;
        }
      }

      return {
        status: response.status,
        headers: responseHeaders,
        body,
      };
    } catch (error) {
      throw new Error(`ClickHouse connection failed: ${error.message}`);
    }
  }

  /**
   * Forward a raw HTTP request to ClickHouse (for passthrough)
   * @param {string} method - HTTP method
   * @param {string} path - URL path and query string
   * @param {object} headers - Request headers
   * @param {string} body - Request body
   * @returns {Promise<{status: number, headers: object, body: string}>}
   */
  async forward(method, path, headers = {}, body = null) {
    const url = `${this.baseUrl}${path}`;

    // Clean up headers
    const cleanHeaders = { ...headers };
    delete cleanHeaders['host'];
    delete cleanHeaders['connection'];
    delete cleanHeaders['transfer-encoding'];

    try {
      const response = await fetch(url, {
        method,
        headers: cleanHeaders,
        body: method !== 'GET' && method !== 'HEAD' ? body : undefined,
      });

      const responseBody = await response.text();

      const responseHeaders = {};
      for (const [key, value] of response.headers.entries()) {
        if (!['connection', 'transfer-encoding', 'keep-alive'].includes(key.toLowerCase())) {
          responseHeaders[key] = value;
        }
      }

      return {
        status: response.status,
        headers: responseHeaders,
        body: responseBody,
      };
    } catch (error) {
      throw new Error(`ClickHouse connection failed: ${error.message}`);
    }
  }

  /**
   * Health check - ping ClickHouse
   */
  async ping() {
    try {
      const response = await fetch(`${this.baseUrl}/ping`);
      return response.ok;
    } catch {
      return false;
    }
  }
}
