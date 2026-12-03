"""Generate fixtures from selected definitions in the pinned Python reference.

No network/service calls, no imports of the upstream package. Source AST nodes are
executed verbatim with their declared standard-library/Pydantic dependencies.
Run: uv run --python 3.12 --with pydantic==2.13.4 scripts/export-upstream-contracts.py
"""
from __future__ import annotations
import ast
from dataclasses import dataclass, asdict
import json
from pathlib import Path
import subprocess
import sys
import types
import typing
from pydantic import BaseModel, ConfigDict, Field
ROOT = Path(__file__).resolve().parent.parent
UPSTREAM = ROOT / 'upstream/langchain-cloudflare'
SOURCE = UPSTREAM / 'libs/langchain-cloudflare/langchain_cloudflare'

def definitions(filename: str, names: set[str]) -> dict:
    parsed = ast.parse((SOURCE / filename).read_text())
    nodes = []
    found = set()
    for node in parsed.body:
        name = getattr(node, 'name', None)
        if isinstance(node, ast.Assign):
            name = node.targets[0].id if isinstance(node.targets[0], ast.Name) else None
        if isinstance(node, ast.AnnAssign):
            name = node.target.id if isinstance(node.target, ast.Name) else None
        if name in names:
            nodes.append(node)
            found.add(name)
    if found != names:
        raise RuntimeError(f'Upstream definitions moved: {names - found}')
    module = types.ModuleType('_upstream_contract_' + filename.replace('.','_'))
    sys.modules[module.__name__] = module
    namespace = module.__dict__
    namespace.update(vars(typing))
    namespace.update(BaseModel=BaseModel,ConfigDict=ConfigDict,Field=Field,dataclass=dataclass,json=json)
    tree = ast.Module(body=[ast.ImportFrom(module='__future__',names=[ast.alias(name='annotations')],level=0),*nodes],type_ignores=[])
    ast.fix_missing_locations(tree)
    exec(compile(tree,str(SOURCE/filename),'exec'),namespace)
    return namespace

chat = definitions('chat_models.py', {'ModelBehavior','_REASONING_BEHAVIOR','MODEL_BEHAVIORS','DEFAULT_MODEL_BEHAVIOR','_DYNAMIC_ROUTE_PREFIX','_AUTO_ROUTER_MODEL','get_model_behavior'})
models = ['@cf/zai/glm-5.3','@cf/zai/glm-4.7-flash','@cf/google/gemma-4','@cf/openai/gpt-oss-120b','@cf/deepseek/model','@cf/ibm/inkling','@cf/moonshot/kimi','@cf/meta/llama-3.3','@cf/mistral/model','@cf/nvidia/nemotron','@cf/qwen/qwen3','unknown','dynamic/mistral-backup','cloudflare/auto']
native = definitions('_structured_output.py', {'NativeField','_compile_schema'})
schemas = [
 {'type':'object','properties':{'text':{'type':'string'},'count':{'type':'integer'},'flag':{'type':'boolean'}}},
 {'type':'object','description':'Invoice','properties':{'nested':{'type':'object','properties':{'tags':{'type':'array','items':{'type':'string'}}},'description':'Details'}}},
 {'type':'object','properties':{'optional':{'anyOf':[{'type':'boolean'},{'type':'null'}]},'choice':{'type':'string','enum':['a','b']}}},
 {'type':'object','properties':{'date':{'type':'string','format':'date'},'time':{'type':'string','format':'date-time'}}},
 {'type':'object','properties':{'ref':{'$ref':'#/$defs/Name'}},'$defs':{'Name':{'type':'string','description':'Name'}}},
 {'type':'object','properties':{'objects':{'type':'array','items':{'type':'object'}}}},
 {'type':'object','properties':{'optional':{'anyOf':[{'type':'object','properties':{'x':{'type':'string'}}},{'type':'null'}]}}},
 {'type':'object','properties':{'recursive':{'$ref':'#/$defs/Node'}},'$defs':{'Node':{'type':'object','properties':{'next':{'$ref':'#/$defs/Node'}}}}},
]
contracts=[]
for schema in schemas:
    try:
        fields=[asdict(field) for field in native['_compile_schema'](schema)]
        contracts.append({'schema':schema,'fields':fields})
    except ValueError as error:
        contracts.append({'schema':schema,'error':str(error)})
output={'upstreamCommit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=UPSTREAM,text=True).strip(),'modelBehaviors':[{'model':model,'behavior':chat['get_model_behavior'](model).model_dump()}for model in models],'nativeSchemas':contracts}
(ROOT/'tests/fixtures/upstream-contracts.json').write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n')
print(f'Exported {len(models)} model and {len(contracts)} native schema contracts from {output["upstreamCommit"]}')
