#!/usr/bin/env python3
"""Build site/data.js from crawl-state.json (nodes + edges) with community detection."""
import json, os, random

BASE = os.path.dirname(os.path.abspath(__file__))

def label_propagation(nodes, edges, seed=42, max_iter=30):
    adj = {n: set() for n in nodes}
    for a, b in edges:
        if a in adj and b in adj:
            adj[a].add(b)
            adj[b].add(a)
    labels = {n: i for i, n in enumerate(nodes)}
    rng = random.Random(seed)
    order = list(nodes)
    for _ in range(max_iter):
        changed = 0
        rng.shuffle(order)
        for n in order:
            if not adj[n]:
                continue
            counts = {}
            for nb in adj[n]:
                counts[labels[nb]] = counts.get(labels[nb], 0) + 1
            best = max(counts.items(), key=lambda kv: (kv[1], -kv[0]))[0]
            if labels[n] != best:
                labels[n] = best
                changed += 1
        if not changed:
            break
    size = {}
    for n, lab in labels.items():
        size[lab] = size.get(lab, 0) + 1
    rank = sorted(size, key=lambda l: -size[l])
    remap = {}
    small_idx = None
    for i, lab in enumerate(rank):
        if size[lab] < 3:
            if small_idx is None:
                small_idx = len(rank)  # put the merged small group last
            remap[lab] = small_idx
        else:
            remap[lab] = i
    return {n: remap[lab] for n, lab in labels.items()}

def main():
    st = json.load(open(os.path.join(BASE, 'crawl-state.json'), encoding='utf-8'))
    nodes, edges = st['nodes'], st['edges']
    edge_set = set()
    deg = {k: 0 for k in nodes}
    clean_edges = []
    for a, b in edges:
        if a == b or a not in nodes or b not in nodes:
            continue
        e = (a, b) if a < b else (b, a)
        if e in edge_set:
            continue
        edge_set.add(e)
        clean_edges.append(e)
        deg[a] += 1
        deg[b] += 1
    comm = label_propagation(nodes, clean_edges) if clean_edges else {k: 0 for k in nodes}
    out_nodes = []
    for k, n in nodes.items():
        url = ('https://www.facebook.com/profile.php?id=' + k[3:]) if k.startswith('id:') \
              else ('https://www.facebook.com/' + k[2:])
        out_nodes.append({'id': k, 'name': n['name'], 'url': url,
                          'mutual': n.get('mutual'), 'deg': deg.get(k, 0), 'comm': comm.get(k, 0)})
    payload = {'nodes': out_nodes,
               'links': [{'source': a, 'target': b, 'count': 1} for a, b in clean_edges]}
    out = os.path.join(BASE, 'site', 'data.js')
    with open(out, 'w', encoding='utf-8') as f:
        f.write('window.FB_GRAPH = ')
        json.dump(payload, f, ensure_ascii=False)
        f.write(';\n')
    print('nodes=%d edges=%d communities=%d -> %s' %
          (len(out_nodes), len(clean_edges), len(set(comm.values())), out))

if __name__ == '__main__':
    main()
