"""Generate a standard-library client for the covered JSON OpenAPI operations."""
import json
import sys
from pathlib import Path

document = json.loads(Path(sys.argv[1]).read_text())
security = document["components"]["securitySchemes"]["roomsIdentity"]
if security.get("scheme") == "bearer":
    header, prefix = "Authorization", "Bearer "
else:
    header, prefix = security["name"], ""

output = f"""# Generated from the Rooms HTTP profile.
import json
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


class RoomsClient:
    def __init__(self, base_url, credential):
        self.base_url = base_url.rstrip("/")
        self.headers = {{{header!r}: {prefix!r} + credential}}

    def _request(self, method, path, query, body):
        query = {{key: str(value).lower() if isinstance(value, bool) else value
                 for key, value in query.items() if value is not None}}
        url = self.base_url + path + ("?" + urlencode(query) if query else "")
        headers = self.headers.copy()
        if body is not None:
            headers["Content-Type"] = "application/json"
        request = Request(url, headers=headers, method=method,
                          data=json.dumps(body).encode() if body is not None else None)
        with urlopen(request, timeout=5) as response:
            return json.load(response)["data"]
"""
for path, methods in document["paths"].items():
    for method, operation in methods.items():
        if not any("application/json" in response.get("content", {})
                   for status, response in operation["responses"].items()
                   if status.startswith("2")):
            continue
        params = operation["parameters"]
        path_params = [p["name"] for p in params if p["in"] == "path"]
        query_params = [p["name"] for p in params if p["in"] == "query"]
        has_body = "requestBody" in operation
        arguments = ["self", *path_params, *(["body"] if has_body else [])]
        arguments.extend(f"{name}=None" for name in query_params)
        replacements = ", ".join(f"{name}=quote(str({name}), safe='')" for name in path_params)
        query = "{" + ", ".join(f"{name!r}: {name}" for name in query_params) + "}"
        output += (
            f"\n    def {operation['operationId']}({', '.join(arguments)}):\n"
            f"        path = {path!r}.format({replacements})\n"
            f"        return self._request({method.upper()!r}, path, {query}, "
            f"{'body' if has_body else 'None'})\n"
        )
Path(sys.argv[2]).write_text(output)
