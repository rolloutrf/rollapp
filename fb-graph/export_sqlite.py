#!/usr/bin/env python3
"""Export the crawled FB friends graph into a SQLite database.

Tables:
  nodes    — every person/page discovered (key, name, url, mutual, degree, community)
  edges    — undirected edges (source_key, target_key)
  meta     — crawl statistics
"""
import json, os, sqlite3

BASE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(BASE, 'fb-graph.db')
STATE = os.path.join(BASE, 'crawl-state.json')
DATAJS = os.path.join(BASE, 'site', 'data.js')

def url_of(key):
    return ('https://www.facebook.com/profile.php?id=' + key[3:]) if key.startswith('id:') \
        else ('https://www.facebook.com/' + key[2:])

def main():
    st = json.load(open(STATE, encoding='utf-8'))
    nodes = st['nodes']

    # community id per node from the built data.js (window.FB_GRAPH = {...};)
    communities = {}
    raw = open(DATAJS, encoding='utf-8').read()
    payload = raw[raw.index('{'):raw.rindex('}') + 1]
    graph = json.loads(payload)
    for n in graph['nodes']:
        communities[n['id']] = n.get('community', n.get('comm'))

    edges = [e for e in st['edges'] if e[0] in nodes and e[1] in nodes and e[0] != e[1]]

    if os.path.exists(DB):
        os.remove(DB)
    con = sqlite3.connect(DB)
    cur = con.cursor()
    cur.executescript('''
        CREATE TABLE nodes (
            key TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            url TEXT NOT NULL,
            mutual INTEGER,
            degree INTEGER NOT NULL DEFAULT 0,
            community INTEGER
        );
        CREATE TABLE edges (
            source_key TEXT NOT NULL REFERENCES nodes(key),
            target_key TEXT NOT NULL REFERENCES nodes(key),
            UNIQUE (source_key, target_key)
        );
        CREATE INDEX idx_edges_source ON edges(source_key);
        CREATE INDEX idx_edges_target ON edges(target_key);
        CREATE INDEX idx_nodes_community ON nodes(community);
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    ''')
    cur.executemany(
        'INSERT INTO nodes (key, name, url, mutual, degree, community) VALUES (?,?,?,?,?,?)',
        [(k, v['name'], url_of(k), v.get('mutual'), v.get('deg', 0), communities.get(k))
         for k, v in nodes.items()])
    cur.executemany(
        'INSERT OR IGNORE INTO edges (source_key, target_key) VALUES (?,?)',
        [(a, b) for a, b in edges])
    cur.executemany('INSERT INTO meta (key, value) VALUES (?,?)', [
        ('visited_pages', str(len(st['visited']))),
        ('nodes', str(len(nodes))),
        ('edges', str(len(edges))),
        ('frontier_remaining', str(len(st['frontier']))),
        ('generated', '2026-12-04'),
        ('method', 'BFS sampled crawl: edge = co-appearance in a friends batch (mutual-friends first)'),
    ])
    con.commit()
    # sanity check
    n = cur.execute('SELECT COUNT(*) FROM nodes').fetchone()[0]
    e = cur.execute('SELECT COUNT(*) FROM edges').fetchone()[0]
    c = cur.execute('SELECT COUNT(DISTINCT community) FROM nodes WHERE community IS NOT NULL').fetchone()[0]
    con.close()
    print('sqlite: %d nodes, %d edges, %d communities -> %s' % (n, e, c, DB))

if __name__ == '__main__':
    main()
