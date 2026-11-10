"""Real Uvicorn verification app using an explicitly isolated database."""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
assert os.environ.get('DB_PATH'), 'DB_PATH must name an isolated evidence database'

if __name__ == '__main__':
    import uvicorn
    from app.main import app
    uvicorn.run(app, host='127.0.0.1', port=int(os.environ.get('VERIFY_PORT', '8000')), log_level='info')
