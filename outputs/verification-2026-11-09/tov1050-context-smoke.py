"""Read-only validation of all configured task metadata contexts."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
from app.core.config import get_config_dir
from app.core.line_registry import normalize_context
from app.core.tov1050_contract import metadata_workbook_for
from app.core.tov1050_metadata import TOV1050MetadataManager
from app.core.tov1050_runs import TOV1050_RUN_PRESETS
from app.core.tov1050_wide_enrichment import WideExcelEnrichmentProvider

providers, contexts = {}, {}
for run in TOV1050_RUN_PRESETS:
    context = normalize_context(run.line, run.section, run.track)
    key = (context.line, context.branch, context.wire_track)
    if key in contexts:
        contexts[key]['tasks'].append(run.task_no)
        continue
    path = metadata_workbook_for(context.line, context.legacy_session, get_config_dir())
    if path not in providers:
        providers[path] = TOV1050MetadataManager(config_path=path).approved_interval_provider()
    provider = providers[path]
    assert isinstance(provider, WideExcelEnrichmentProvider), str(path)
    data = provider.context(context.line, context.legacy_session, context.wire_track)
    assert data['atoms'] and any(a['active_tension_lengths'] for a in data['atoms']), key
    provider.verify_sources()
    contexts[key] = {'line':key[0], 'branch':key[1], 'track':key[2], 'tasks':[run.task_no],
                     'metadata_workbook':path.name, 'metadata_sha256':provider.digest,
                     'sheet':data['source_sheet'], 'atoms':len(data['atoms']),
                     'tension_lengths':len({tl for a in data['atoms'] for tl in a['active_tension_lengths']})}
result = {'preset_count':len(TOV1050_RUN_PRESETS),'context_count':len(contexts),
          'workbook_count':len(providers),'all_contexts_valid':True,'contexts':list(contexts.values())}
Path(__file__).with_suffix('.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
print(json.dumps({k:v for k,v in result.items() if k!='contexts'}))
