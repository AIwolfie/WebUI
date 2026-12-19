"""
Localhost AI Chat - Static Web Server & CORS Bypass Proxy
Zero pip dependencies required (Uses only Python standard library)
"""

import http.server
import urllib.request
import urllib.error
import urllib.parse
import json
import sys
import os

PORT = 8000
DIRECTORY = os.path.dirname(os.path.abspath(__file__))

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class LocalhostAIHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def do_GET(self):
        if self.path == '/api/proxy':
            self.handle_proxy()
        else:
            super().do_GET()

    def do_POST(self):
        """Proxy POST requests to bypass browser CORS restrictions"""
        if self.path.startswith('/api/proxy') or self.path.startswith('/proxy'):
            self.handle_proxy()
        else:
            self.send_error(404, "Endpoint not found")

    def handle_proxy(self):
        origin = self.headers.get('Origin')
        port = self.server.server_port
        if origin and origin not in (f'http://localhost:{port}', f'http://127.0.0.1:{port}'):
            self.send_error(403, 'Open the app on localhost to use the proxy')
            return
        target_url = self.headers.get('x-target-url')
        if not target_url or urllib.parse.urlsplit(target_url).scheme not in ('http', 'https'):
            self.send_response(400)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{"error": "Missing x-target-url header"}')
            return

        if self.command == 'GET' and not urllib.parse.urlsplit(target_url).path.endswith('/models'):
            self.send_error(400, 'Expected model list endpoint')
            return

        # Read request body
        content_length = int(self.headers.get('Content-Length', 0))
        post_data = self.rfile.read(content_length) if content_length > 0 else None

        # Build proxy request
        req = urllib.request.Request(target_url, data=post_data, method=self.command)

        # Forward headers
        forward_headers = ['Authorization', 'x-api-key', 'anthropic-version', 'Content-Type', 'Accept', 'User-Agent']
        for h in forward_headers:
            val = self.headers.get(h)
            if val:
                req.add_header(h, val)

        try:
            opener = urllib.request.build_opener(NoRedirect)
            with opener.open(req, timeout=120) as response:
                self.send_response(response.status)
                
                self.send_header('Content-Type', response.headers.get('Content-Type', 'application/octet-stream'))
                self.end_headers()

                # Stream response chunks back to client
                while True:
                    chunk = response.read1(8192)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()

        except urllib.error.HTTPError as e:
            err_body = e.read()
            self.send_response(502 if 300 <= e.code < 400 else e.code)
            self.send_header('Content-Type', e.headers.get('Content-Type', 'application/json'))
            self.end_headers()
            self.wfile.write(err_body)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as e:
            self.send_response(502)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            err_msg = json.dumps({"error": f"Proxy request failed: {str(e)}"}).encode('utf-8')
            self.wfile.write(err_msg)

    def end_headers(self):
        # Disable caching for local development
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()


def run_server(port=PORT):
    # Enable SO_REUSEADDR so port is immediately freed on restart
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), LocalhostAIHandler) as httpd:
        print("=" * 60)
        print("          Localhost AI Chat Web Server + CORS Proxy")
        print("=" * 60)
        print(f"\nLocal App URL:  http://localhost:{port}")
        print(f"CORS Proxy URL: http://localhost:{port}/api/proxy\n")
        print("Press Ctrl+C to stop the server.")
        print("=" * 60)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server gracefully...")
            httpd.shutdown()


if __name__ == '__main__':
    port = PORT
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass
    run_server(port)
