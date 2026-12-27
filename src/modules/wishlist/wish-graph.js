import { buildGraph, calculateGraphPositions } from "../contacts/fb-graph-engine.js";
import { listDisplayTitle, UNSORTED_LIST_TITLE } from "../categories/list-navigation.js";
import { buildWishGroupGridItems, filterWishGroups } from "./wish-groups.js";

export function wishGraphStatus(wish) {
  if (wish.status === "fulfilled") return wish.sale?.active ? "selling" : "owned";
  return wish.status === "active" ? "wanted" : null;
}

const leaf = wish => ({ id: "wish:" + wish.id, title: wish.title, wish });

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
        id: `group:${space}:${item.id}`, title: item.group.title, children: item.wishes.map(leaf),
      });
    return { id: `list:${space}:${id}`, title, children, unsorted: scopeBySpace };
  }
  const branches = lists.map(list => branch(list.id, listDisplayTitle(list), members.get(list.id)));
  if (unsorted.length) branches.unshift(branch(generalList?.id, UNSORTED_LIST_TITLE, unsorted, true));
  if (shared.length) branches.push({ id: "shared:" + space, title: "Совместные со мной", children: shared.map(leaf) });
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
      id: `friend:${space}:${friend.id}`, title: friend.name || friend.username, friend, children,
    });
  }
  return branches;
}

export function searchBranches(nodes, query) {
  if (!query) return nodes;
  return nodes.flatMap(node => {
    if (node.title.toLocaleLowerCase("ru").includes(query)) return [node];
    const children = searchBranches(node.children || [], query);
    return children.length ? [{ ...node, children }] : [];
  });
}

// A wish may belong to several lists. Draw it once and retain each edge.
export function layoutWishGraph(owner, branches) {
  const nodes = new Map();
  const links = [];
  function visit({ id, title, wish, friend, children, unsorted }, parent, spaceIndex) {
    if (!nodes.has(id)) nodes.set(id, { id, name: title, degree: 0, wish, friend, spaceIndex, unsorted, isSpace: parent === "owner" });
    if (parent) {
      links.push({ source: parent, target: id });
      nodes.get(parent).degree++;
      nodes.get(id).degree++;
    }
    children?.forEach((child, index) => visit(child, id, spaceIndex ?? index));
  }
  visit({ id: "owner", title: owner, children: branches });
  const topology = { nodes: [...nodes.values()], links };
  const positions = calculateGraphPositions(topology);
  const graph = buildGraph(topology, positions);
  graph.centerId = "owner";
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
