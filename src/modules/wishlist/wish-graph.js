import { buildGraph, calculateGraphPositions } from "../contacts/fb-graph-engine.js";
import { listDisplayTitle, UNSORTED_LIST_TITLE } from "../categories/list-navigation.js";
import { buildWishGroupGridItems, filterWishGroups } from "./wish-groups.js";

export function wishGraphStatus(wish) {
  if (wish.status === "fulfilled") return wish.sale?.active ? "selling" : "owned";
  return wish.status === "active" ? "wanted" : null;
}

const leaf = wish => ({ entity: wish.graphOwner || wish.sharedBy ? null : "wishlist:" + wish.id, id: "wish:" + wish.id, title: wish.title, wish });

export function wishBranches({ lists, wishes, groups, generalList, space, shared = [] }) {
  const members = new Map(lists.map(list => [list.id, []]));
  const unsorted = [];
  for (const wish of wishes) {
    const targets = (wish.listIds || []).filter(id => members.has(id));
    if (!targets.length) unsorted.push(wish);
    for (const id of targets) members.get(id).push(wish);
  }
  function branch(id, title, items, scopeBySpace = false) {
    const visible = filterWishGroups({
      groups, listId: id, selectedSpace: space, scopeBySpace,
      visibleWishIds: new Set(items.map(item => item.id)),
    });
    const children = buildWishGroupGridItems({ wishes: items, groups: visible }).map(item =>
      item.type === "wish" ? leaf(item.wish) : {
        entity: "group:" + item.id, id: `group:${space}:${item.id}`, title: item.group.title, children: item.wishes.map(leaf),
      });
    return { entity: scopeBySpace ? null : "list:" + id, id: `list:${space}:${id}`, title, children, unsorted: scopeBySpace };
  }
  const branches = lists.map(list => branch(list.id, listDisplayTitle(list), members.get(list.id)));
  if (unsorted.length) branches.unshift(branch(generalList?.id, UNSORTED_LIST_TITLE, unsorted, true));
  if (shared.length) branches.push({ id: "shared:" + space, title: "Совместные со мной", children: shared.map(wish => ({...leaf(wish), entity:null})) });
  return branches;
}

export function friendBranches(friends, space, status, sharedIds) {
  const branches = [];
  for (const { wishes, ...friend } of friends) {
    const children = wishes.filter(wish =>
      !sharedIds.has(wish.id) &&
      (wish.spaces.length ? wish.spaces.includes(space) : space === "products") &&
      (status === "all" || wishGraphStatus(wish) === status)
    ).map(wish => leaf({ ...wish, graphOwner: friend }));
    if (children.length) branches.push({
      entity: "friend:" + friend.id, id: `friend:${space}:${friend.id}`, title: friend.name || friend.username, friend, children,
    });
  }
  return branches;
}

export function searchBranches(nodes, query, matches) {
  if (!query) return nodes;
  return nodes.flatMap(node => {
    if (matches?.has(node.entity) || node.title.toLocaleLowerCase("ru").includes(query)) return [node];
    const children = searchBranches(node.children || [], query, matches);
    return children.length ? [{ ...node, children }] : [];
  });
}

// Resolve links against the filtered tree first. Never reintroduce a hidden
// wish through a secondary edge. Non-wishlist components have their own root.
export function linkedBranches(branches, data, query, filtered) {
  if (!data?.edges?.length) return [searchBranches(branches, query), []];
  const tree = new Map();
  function index(nodes) {
    for (const node of nodes) {
      if (node.entity && !tree.has(node.entity)) tree.set(node.entity, node.id);
      if (node.children) index(node.children);
    }
  }
  index(branches);
  const available = data.entities.filter(item => tree.has(item.key) || !["wishlist","list","group"].includes(item.kind));
  const keys = new Set(available.map(item => item.key));
  const adjacent = new Map();
  function add(a,b) {
    if (!adjacent.has(a)) adjacent.set(a,[]);
    adjacent.get(a).push(b);
  }
  for (const {source,target} of data.edges) {
    if (keys.has(source) && keys.has(target)) {
      add(source,target);
      add(target,source);
    }
  }
  const visible = new Set(filtered ? tree.keys() : adjacent.keys());
  if (filtered) for (const key of visible) {
    for (const next of adjacent.get(key) || []) visible.add(next);
  }
  const matches = new Set();
  if (query) {
    for (const item of available) {
      if (!visible.has(item.key) || !item.title.toLocaleLowerCase("ru").includes(query)) continue;
      matches.add(item.key);
      for (const next of adjacent.get(item.key) || []) matches.add(next);
    }
  }
  const extra = [];
  for (const {key,kind,title} of available) {
    if (!visible.has(key) || !adjacent.has(key) || tree.has(key) || (query && !matches.has(key))) continue;
    const id = "entity:" + key;
    tree.set(key,id);
    extra.push({id, title, entity:key, kind});
  }
  const roots = [...searchBranches(branches, query, matches)];
  if (extra.length) roots.push({id:"connections",title:"Связи",children:extra});
  const links = data.edges.map(({source,target}) => ({source:tree.get(source),target:tree.get(target),kind:"manual"}));
  return [roots,links];
}

// A wish may belong to several lists. Draw it once and retain each edge.
export function layoutWishGraph(owner, branches, connections = []) {
  const nodes = new Map();
  const links = [];
  function visit({ id, title, wish, friend, entity, kind, children, unsorted }, parent, spaceIndex) {
    if (!nodes.has(id)) nodes.set(id, { id, name: title, degree: 0, wish, friend, entity, kind, spaceIndex, unsorted, isSpace: parent === "owner" });
    if (parent) {
      links.push({ source: parent, target: id });
      nodes.get(parent).degree++;
      nodes.get(id).degree++;
    }
    children?.forEach((child, index) => visit(child, id, spaceIndex ?? index));
  }
  visit({ id: "owner", title: owner, children: branches });
  for (const link of connections) {
    if (!nodes.has(link.source) || !nodes.has(link.target)) continue;
    links.push(link);
    nodes.get(link.source).degree++;
    nodes.get(link.target).degree++;
  }
  const topology = { nodes: [...nodes.values()], links };
  const positions = calculateGraphPositions(topology);
  const graph = buildGraph(topology, positions);
  graph.centerId = "owner";
  graph.personalLinks = true;
  const profile = graph.byId.get(graph.centerId);
  profile.x = profile.y = 0;
  profile.r = 23;
  // Force positions were computed for small dots. Find nearby free space
  // for each larger photograph, reserving the profile's position first.
  const cell = 40;
  const buckets = new Map();
  function place(node, x, y) {
    const col = Math.floor(x / cell);
    const row = Math.floor(y / cell);
    for (let i = col - 1; i <= col + 1; i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        const neighbors = buckets.get(i * 65536 + j);
        if (neighbors?.some(other => (x - other.x) ** 2 + (y - other.y) ** 2 < (node.r + other.r + 4) ** 2)) return false;
      }
    }
    node.x = x;
    node.y = y;
    const key = col * 65536 + row;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(node);
    return true;
  }
  place(profile, 0, 0);
  // Put the widest space caption on the vertical axis.
  const top = branches.reduce((best, branch, index) => branch.title.length > branches[best].title.length ? index : best, 0);
  const angleFor = index => -Math.PI / 2 + (index - top) * 2 * Math.PI / branches.length;
  const spread = 1.6;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (const node of graph.nodes) {
    if (node === profile || node.isSpace) continue;
    node.r = node.friend ? 17 : node.wish ? 12 : 7;
    const distance = Math.hypot(node.x, node.y);
    const radius = Math.hypot(54, distance * spread);
    const angle = Math.atan2(node.y, node.x);
    const bias = branches.length > 1 ? 84 : 0;
    const x = radius * Math.cos(angle) + bias * Math.cos(angleFor(node.spaceIndex));
    const y = radius * Math.sin(angle) + bias * Math.sin(angleFor(node.spaceIndex));
    for (let i = 0; ; i++) {
      const step = 18 * Math.sqrt(i);
      if (place(node, x + step * Math.cos(i * goldenAngle), y + step * Math.sin(i * goldenAngle))) break;
    }
  }
  // Reserve a ring for the space names. Moving the surrounding nodes
  // radially outwards keeps the separation established above.
  const extent = graph.nodes.reduce((max, node) => Math.max(max, Math.abs(node.x), Math.abs(node.y)), 0);
  profile.r = Math.max(profile.r, extent * 0.2);
  const ring = profile.r * 3.6;
  for (const node of graph.nodes) {
    if (node === profile) continue;
    if (node.isSpace) {
      node.r = Math.max(9, profile.r * 0.24);
      node.x = ring * Math.cos(angleFor(node.spaceIndex));
      node.y = ring * Math.sin(angleFor(node.spaceIndex));
    } else {
      const factor = 1 + (ring + profile.r * 1.5) / Math.hypot(node.x, node.y);
      node.x *= factor;
      node.y *= factor;
    }
  }
  graph.nodes.sort((a, b) => Number(b.isSpace) - Number(a.isSpace));
  return graph;
}
