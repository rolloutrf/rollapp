#!/usr/bin/env python3
"""BFS crawler over friends' /friends pages.
Each visit yields a server-rendered batch of that friend's friends (sorted with
mutual-friends first). Intersecting batches with the known node set yields edges;
new people join the frontier. State is persisted to crawl-state.json (resumable).
Usage: crawl.py [max_visits]
"""
import json, os, re, subprocess, sys, time

BASE = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(BASE, 'crawl-state.json')
DAEMON = 'http://127.0.0.1:10086/command'
SESSION = 'fb-friend-graph'

EXTRACT_CODE = r'''(() => {
  const main = document.querySelector("div[role=main]") || document.body;
  const bad = /^(Facebook|Главная|Видео|Marketplace|Группы|Игры|Друзья|Все|Информация|Reels|Фото|Подписчики|Подписки|Ещё|Поиск|Сообщение)?$/;
  const skip = /^\/(friends|followers|following|about|photos|reels_tab|map|places|videos|watch|marketplace|groups|events|pages|notes|bookmarks|settings|help|login|profile_badge|photo)/;
  const out = [];
  const seen = {};
  const anchors = [...main.querySelectorAll('a[href]')];
  for (const a of anchors) {
    const href = (a.getAttribute('href') || '').replace('https://www.facebook.com', '').replace('https://facebook.com', '').split('?')[0].replace(/\/$/, '');
    let key = null;
    let m = href.match(/^\/profile\.php$/);
    const full = a.getAttribute('href') || '';
    const idm = full.match(/[?&]id=(\d+)/);
    if (idm) key = 'id:' + idm[1];
    else if (/^\/[A-Za-z0-9.]{2,60}$/.test(href) && !skip.test(href)) key = 'u:' + href.slice(1).toLowerCase();
    if (!key || seen[key]) continue;
    const name = a.textContent.trim();
    if (!name || name.length < 2 || name.length > 60 || bad.test(name)) continue;
    if (/подпис|общих|местополож|Подтвержденный|местах/i.test(name)) continue;
    // mutual count near the card
    let mutual = null;
    let p = a.parentElement;
    for (let i = 0; i < 5 && p && p !== main; i++) {
      const mm = p.textContent.match(/(\d[\d\s\u00A0]*)\s*(общих|общий|общая)/);
      if (mm) { mutual = int(mm[1].replace(/[^\d]/g, '')); break; }
      p = p.parentElement;
    }
    function int(x){ return parseInt(x,10) || 0; }
    seen[key] = 1;
    out.push({key: key, name: name, mutual: mutual});
  }
  return JSON.stringify({url: location.href, people: out});
})()'''


def wb(action, args, timeout=60):
    body = json.dumps({'action': action, 'args': args, 'session': SESSION})
    r = subprocess.run(['curl', '-s', '-X', 'POST', DAEMON, '-H',
                        'Content-Type: application/json', '-d', body, '--max-time', str(timeout)],
                       capture_output=True, text=True)
    return json.loads(r.stdout) if r.stdout.strip().startswith('{') else {'ok': False, 'raw': r.stdout[:200]}


def load_state():
    if os.path.exists(STATE):
        return json.load(open(STATE, encoding='utf-8'))
    seeds = [json.loads(l) for l in open(os.path.join(BASE, 'friends.jsonl'), encoding='utf-8') if l.strip()]
    st = {
        'visited': [],            # list of keys
        'frontier': [],           # list of [key, name, mutual, score]
        'nodes': {},              # key -> {name, mutual, deg}
        'edges': [],              # [keyA, keyB]
        'edge_set': [],
        'seeds': seeds,
    }
    for s in seeds:
        key = 'id:' + str(s['id']) if str(s['id']).isdigit() and 'profile.php' in s['url'] else 'u:' + s['url'].rstrip('/').split('/')[-1].lower()
        st['nodes'][key] = {'name': s['name'], 'mutual': s.get('mutual'), 'deg': 0}
        st['frontier'].append([key, s['name'], s.get('mutual') or 0, s.get('mutual') or 0])
    return st


def save_state(st):
    tmp = STATE + '.tmp'
    json.dump(st, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False)
    os.replace(tmp, STATE)


def main():
    max_visits = int(sys.argv[1]) if len(sys.argv) > 1 else 400
    st = load_state()
    visited = set(st['visited'])
    edge_set = set(tuple(e) for e in st['edge_set'])
    log = open(os.path.join(BASE, 'crawl.log'), 'a', encoding='utf-8')

    def logline(msg):
        line = time.strftime('%H:%M:%S ') + msg
        print(line, flush=True)
        log.write(line + '\n')
        log.flush()

    visits = 0
    fails = 0
    while visits < max_visits:
        # pick next: highest score not visited
        cand = None
        st['frontier'].sort(key=lambda x: -(x[3] if len(x) > 3 else 0))
        while st['frontier']:
            c = st['frontier'].pop(0)
            if c[0] not in visited:
                cand = c
                break
        if not cand:
            logline('frontier exhausted')
            break
        key, name, mutual, score = cand
        url = 'https://www.facebook.com/profile.php?id=' + key[3:] if key.startswith('id:') else 'https://www.facebook.com/' + key[2:]
        try:
            wb('navigate', {'url': url + '/friends'}, timeout=90)
            time.sleep(11)
            res = wb('evaluate', {'code': EXTRACT_CODE}, timeout=60)
            val = json.loads(res['data']['value'])
            people = val['people']
            if 'facebook.com' not in (val.get('url') or ''):
                raise RuntimeError('page not loaded: ' + str(val.get('url'))[:80])
        except Exception as e:
            fails += 1
            logline('FAIL %s (%s): %s' % (name, key, str(e)[:120]))
            if fails > 6:
                logline('too many failures, pausing 90s')
                time.sleep(90)
                fails = 0
            st['frontier'].append([key, name, mutual, score - 1])
            save_state(st)
            continue
        visited.add(key)
        st['visited'].append(key)
        new_nodes = 0
        new_edges = 0
        for p in people:
            pk = p['key']
            if pk not in st['nodes']:
                st['nodes'][pk] = {'name': p['name'], 'mutual': p['mutual'], 'deg': 0}
                new_nodes += 1
            if pk != key:
                e = (key, pk) if key < pk else (pk, key)
                if e not in edge_set:
                    edge_set.add(e)
                    st['edges'].append([e[0], e[1]])
                    st['nodes'][pk]['deg'] += 1
                    st['nodes'][key]['deg'] = st['nodes'][key].get('deg', 0) + 1
                    new_edges += 1
            # frontier update
            if pk not in visited and all(f[0] != pk for f in st['frontier']):
                m = st['nodes'][pk].get('mutual') or 0
                st['frontier'].append([pk, p['name'], m, m + 2 * st['nodes'][pk]['deg']])
        visits += 1
        logline('VISIT %d %s (%s): people=%d newNodes=%d newEdges=%d | nodes=%d edges=%d frontier=%d' %
                (visits, name, key, len(people), new_nodes, new_edges,
                 len(st['nodes']), len(edge_set), len(st['frontier'])))
        save_state(st)
        time.sleep(3)
    save_state(st)
    logline('DONE visits=%d nodes=%d edges=%d' % (visits, len(st['nodes']), len(edge_set)))


if __name__ == '__main__':
    main()
