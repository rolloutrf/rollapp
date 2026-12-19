"""Keep current and previous verified Rollapp releases; never prune unknown tags."""
import json, re, subprocess, sys
from pathlib import Path

repo = 'cr.yandex/crpvg7pqnbpjl26q93f6/rollapp:'
host = 'xn--80avakiab.xn--p1ai'
state = Path('/var/lib/rollapp-retention/releases.json')

def run(*args):
    return subprocess.check_output(args, text=True, timeout=40).strip()

def inspect(kind, name):
    return json.loads(run('docker', kind, 'inspect', name))[0]

def valid(tag):
    return re.fullmatch(re.escape(repo)+'[0-9a-f]{40}', tag) is not None

def healthy():
    container = inspect('container','rollapp')
    tag = container['Config']['Image']
    if not valid(tag) or not container['State']['Running']:
        raise RuntimeError('Unexpected runtime')
    if inspect('image',tag)['Id'] != container['Image']:
        raise RuntimeError('Tag changed')
    data = json.loads(run('curl','-fsS','--max-time','10','--resolve',host+':443:127.0.0.1',
                          'https://'+host+'/api/healthz'))
    if data.get('ok') is not True or data.get('version') != tag[len(repo):]:
        raise RuntimeError('Health/version mismatch')
    return tag

def rotate(history, current):
    if not valid(current) or len(history)<2 or not all(map(valid,history)) or len(set(history))!=len(history):
        raise ValueError('Invalid release history')
    return [current]+[tag for tag in history if tag!=current]

def save(history):
    tmp=state.with_suffix('.tmp')
    tmp.write_text(json.dumps(history)+'\n')
    tmp.replace(state)

def main():
    current=healthy()
    if len(sys.argv)==3 and sys.argv[1]=='--seed' and not state.exists():
        previous=repo+sys.argv[2]
        history=rotate([current,previous],current)
        inspect('image',previous)
        save(history)
    old=json.loads(state.read_text())
    history=rotate(old,current)
    inspect('image',history[1])
    if history!=old:
        save(history)
    if len(history)==2:
        return
    for tag in history[2:]:
        if tag in run('docker','image','ls','--format','{{.Repository}}:{{.Tag}}').splitlines():
            image=inspect('image',tag)
            if image['RepoTags']!=[tag] or not image['RepoDigests']:
                print('Skip shared or local image',tag)
                continue
            digest=next(d for d in image['RepoDigests'] if d.startswith(repo[:-1]+'@sha256:'))
            run('docker','manifest','inspect',digest)
            if healthy()!=current:
                raise RuntimeError('Deployment in progress')
            if run('docker','ps','-aq','--filter','ancestor='+image['Id']):
                print('Still referenced',tag)
                continue
            if inspect('image',tag)['Id']!=image['Id']:
                raise RuntimeError('Candidate changed')
            print(run('docker','image','rm',tag))
        history.remove(tag)
        save(history)

if __name__=='__main__':
    main()
