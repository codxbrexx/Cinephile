import os
import subprocess
import time

print("🎬 Launching Cinephile Full-Stack Server on Hugging Face...")

# Build frontend if dist doesn't exist
if not os.path.exists("dist"):
    print("📦 Building React Frontend dist...")
    subprocess.run(["npm", "run", "build"], check=True)

# Launch Node.js dev-api-server (handles both /api/ and static dist/ on port 7860)
port = os.environ.get("PORT", "7860")
print(f"🚀 Server listening on port {port}...")
os.system(f"PORT={port} node dev-api-server.mjs")
