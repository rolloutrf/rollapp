#!/usr/bin/env python3
"""Export the crawled FB friends graph to JSON and GEXF (Gephi)."""
import json, html, os

BASE = os.path.dirname(os.path.abspath(__file__))

def main():
    s = json.load(open(os.path.join(BASE, 'crawl-state.json'), encoding='utf-8'))
    nodes = s['nodes']
    edges = [e for e in s['edges'] if e[0] in nodes and e[1] in nodes and e[0] != e[1]]

    def url_of(key):
        return ('https://www.facebook.com/profile.php?id=' + key[3:]) if key.startswith('id:') \
            else ('https://www.facebook.com/' + key[2:])

    data = {
        'meta': {
            'source': 'facebook-friends-bfs-crawl',
            'generated': '2026-12-04',
            'visited_pages': len(s['visited']),
            'note': 'Sampled BFS crawl: each node is a person/page; edges = co-appearance in a friends batch (sorted by mutual friends)',
        },
        'nodes': [
            {'id': k, 'name': v['name'], 'url': url_of(k),
             'mutual': v.get('mutual'), 'degree': v.get('deg', 0)}
            for k, v in nodes.items()
        ],
        'edges': [{'source': a, 'target': b} for a, b in edges],
    }
    json.dump(data, open(os.path.join(BASE, 'fb-graph-export.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)

    deg = {}
    for a, b in edges:
        deg[a] = deg.get(a, 0) + 1
        deg[b] = deg.get(b, 0) + 1
    parts = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<gexf xmlns="http://www.gexf.net/1.2draft" version="1.2">',
             '<meta><creator>fb-graph BFS crawler</creator><description>Facebook friends graph (sampled)</description></meta>',
             '<graph mode="static" defaultedgetype="undirected">',
             '<attributes class="node"><attribute id="0" title="degree" type="integer"/><attribute id="1" title="mutual" type="integer"/></attributes>',
             '<nodes>']
    for k, v in nodes.items():
        esc = html.escape(v['name'], quote=True)
        parts.append('<node id="%s" label="%s"><attvalues><attvalue for="0" value="%d"/><attvalue for="1" value="%s"/></attvalues></node>'
                     % (html.escape(k, quote=True), esc, deg.get(k, 0), v.get('mutual') or 0))
    parts.append('</nodes><edges>')
    for i, (a, b) in enumerate(edges):
        parts.append('<edge id="%d" source="%s" target="%s"/>' % (i, html.escape(a, quote=True), html.escape(b, quote=True)))
    parts.append('</edges></graph></gexf>')
    open(os.path.join(BASE, 'fb-graph.gexf'), 'w', encoding='utf-8').write('\n'.join(parts))
    print('exported: %d nodes, %d edges' % (len(nodes), len(edges)))

if __name__ == '__main__':
    main()
