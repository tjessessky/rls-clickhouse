/**
 * ClickHouse HTTP Client
 * Forwards requests to the actual ClickHouse server
 */

export class ClickHouseClient {
  constructor(config) {
    this.host = config.host || 'localhost';
    this.port = config.port || 8123;
    this.user = config.user || 'default';
    this.password = config.password || '';
    this.database = config.database || 'default';
    this.baseUrl = `http://${this.host}:${this.port}`;
  }

  /**
   * Get auth query parameters for ClickHouse
   */
  getAuthParams() {
    const params = {
      user: this.user,
      database: this.database,
    };
    if (this.password) {
      params.password = this.password;
    }
    return params;
  }

  /**
   * Forward a query to ClickHouse
   * @param {string} query - The SQL query to execute
   * @param {object} options - Additional options (headers, params)
   * @returns {Promise<{status: number, headers: object, body: Buffer}>}
   */
  async query(query, options = {}) {
    const url = new URL(this.baseUrl);

    // Add auth parameters
    for (const [key, value] of Object.entries(this.getAuthParams())) {
      url.searchParams.set(key, value);
    }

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

      // Read as binary to preserve compressed/binary responses
      const arrayBuffer = await response.arrayBuffer();
      const body = Buffer.from(arrayBuffer);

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
   * @returns {Promise<{status: number, headers: object, body: Buffer}>}
   */
  async forward(method, path, headers = {}, body = null) {
    const url = new URL(`${this.baseUrl}${path}`);

    // Add auth parameters
    for (const [key, value] of Object.entries(this.getAuthParams())) {
      url.searchParams.set(key, value);
    }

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

      // Read as binary to preserve compressed/binary responses
      const arrayBuffer = await response.arrayBuffer();
      const responseBody = Buffer.from(arrayBuffer);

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
