"""Verification-only Uvicorn app; isolated DB_PATH is required by the runner."""
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
assert os.environ.get('DB_PATH'), 'Verification requires an isolated DB_PATH'

from app.main import app
from app.api.endpoints import analysis


@app.post('/api/verification/long-job')
def long_job(body: dict):
    seconds = min(315, max(1, int(body.get('seconds', 310))))
    def work(context):
        for elapsed in range(seconds):
            context.progress('verification_wait', elapsed, seconds, 'seconds')
            time.sleep(1)
        return {'seconds': seconds, 'verification_only': True}
    return analysis.JOBS.submit('verification', body['client_session_id'], lambda: work)


if __name__ == '__main__':
    import uvicorn
    uvicorn.run(app, host='127.0.0.1', port=8000, log_level='info')
