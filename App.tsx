import React, { useEffect, useMemo, useState } from 'react';
import { Image, Pressable, SafeAreaView, ScrollView, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, G, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import { StatusBar } from 'expo-status-bar';

import data from './src/data/kvs_school.json';
import { FLOOR_PLANS, IMG_H, IMG_W, toPx } from './src/plans';
import {
  Plan, Route, SCENARIOS, SchoolGraph, arrivalText, bottlenecks, describe, plan as makePlan, routeFrom,
} from './src/router/router';
import {
  RollCall, cyclePupil, markRestPresent, newRollCall, parseRoster, reportText, summarize, unaccounted, withRoster,
} from './src/rollcall/logic';
import { loadRollcalls, saveRollcalls } from './src/rollcall/storage';
import { FLOOR_LABEL, locate, waypointLabel, waypointNodes } from './src/waypoints';

const C = { navy: '#0f2742', orange: '#f26b21', teal: '#16a095', ink: '#1b2733', mute: '#6b7785', card: '#ffffff', bg: '#f3f1ea', line: '#d9d5c8', red: '#d62828' };
const AP_COLOR: Record<string, string> = { AP_FRONT: '#1f77b4', AP_REAR: '#e67e22', AP_HIGH: '#2e9e4f', AP_REFUGE_2F: '#8e5bc4' };

interface Session { room: string; route: Route; idx: number; headcount: number }

const fmtTime = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
const fmtShort = (s: number) => `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s`;

/** Consecutive route nodes on one floor, as polylines (pixel strings). */
function runs(g: SchoolGraph, nodes: string[], floor: number, toPoint: (xy: [number, number]) => [number, number]): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  for (const id of nodes) {
    const n = g.node(id);
    if (n.floor === floor) {
      cur.push(toPoint(n.local_xy).map((v) => v.toFixed(1)).join(','));
    } else {
      if (cur.length > 1) out.push(cur.join(' '));
      cur = [];
    }
  }
  if (cur.length > 1) out.push(cur.join(' '));
  return out;
}

export default function App() {
  const g = useMemo(() => new SchoolGraph(data), []);
  const { width: winW } = useWindowDimensions();
  const [scenarioKey, setScenarioKey] = useState('fire');
  const [floor, setFloor] = useState(1);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [calls, setCalls] = useState<Record<string, RollCall>>({});
  const [callsLoaded, setCallsLoaded] = useState(false);
  const [editRoster, setEditRoster] = useState(false);
  const [rosterText, setRosterText] = useState('');
  const [whereOpen, setWhereOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  // Roll-calls live on the device so they survive a restart and need no network.
  useEffect(() => { loadRollcalls().then((r) => { setCalls(r); setCallsLoaded(true); }); }, []);
  useEffect(() => { if (callsLoaded) saveRollcalls(calls); }, [calls, callsLoaded]);

  const scenario = SCENARIOS[scenarioKey];
  const blocks = useMemo(() => ({ edges: new Set(blocked), nodes: new Set<string>() }), [blocked]);
  const current: Plan = useMemo(() => makePlan(g, scenario, { congestion: true, blocks }), [g, scenario, blocks]);
  const worst = useMemo(() => bottlenecks(g, current, 1)[0], [g, current]);
  const totalPupils = current.assignments.reduce((t, a) => t + a.occupants, 0) + current.shortfall;

  const planDef = FLOOR_PLANS[floor];
  const [zoom, setZoom] = useState(false);
  const wide = winW >= 900;
  const fitW = winW - 24;
  const planW = wide ? fitW : zoom ? fitW * 2.4 : fitW;   // phones: fit the whole plan, or zoom and scroll sideways
  const planH = (planW * IMG_H) / IMG_W;
  const sc = planW / IMG_W;
  const px = (xy: [number, number]) => toPx(planDef, xy);

  const rooms = useMemo(
    () => [...g.nodes.values()].filter((n) => (n.type === 'classroom' || n.type === 'room') && (n.occupants ?? 0) > 0 && n.floor === floor),
    [g, floor],
  );
  const unplacedIds = new Set(current.unassigned.map((u) => u.room));

  const switchScenario = (key: string) => {
    setScenarioKey(key); setBlocked([]); setSession(null); setNotice(null);
  };

  const pickRoom = (id: string) => {
    const a = current.assignments.find((x) => x.room === id);
    if (!a) { setSession(null); setNotice(`No safe route for ${g.node(id).name} in this scenario. Use the manual plan and contact the warden.`); return; }
    setNotice(null);
    setSession({ room: id, route: a.route, idx: 0, headcount: a.occupants });
    setFloor(g.node(id).floor);
  };

  const steps = session ? describe(g, session.route) : [];
  const arrived = !!session && session.idx >= session.route.nodes.length - 1;
  const stepNow = session ? steps.findIndex((s) => session.idx >= s.fromIdx && session.idx < s.toIdx) : -1;

  const goTo = (idx: number) => {
    if (!session) return;
    setSession({ ...session, idx });
    setFloor(g.node(session.route.nodes[idx]).floor);
  };
  const next = () => { if (session && !arrived) goTo(steps[stepNow].toIdx); };
  const back = () => { if (session && stepNow > 0) goTo(steps[stepNow - 1].fromIdx); };

  const blockAhead = () => {
    if (!session || arrived) return;
    const here = session.route.nodes[session.idx];
    const eid = g.edgeBetween(here, session.route.nodes[session.idx + 1]).edgeId;
    const nextBlocked = [...blocked, eid];
    const nb = { edges: new Set(nextBlocked), nodes: new Set<string>() };
    const p2 = makePlan(g, scenario, { congestion: true, blocks: nb });
    const r2 = routeFrom(g, here, scenario, { blocks: nb, load: p2.edgeLoad, planLoad: p2.load, headcount: session.headcount });
    const before = new Map(current.assignments.map((a) => [a.room, a.route.edgeIds.join('|')]));
    const changed = p2.assignments.filter((a) => before.get(a.room) !== a.route.edgeIds.join('|')).length;
    setBlocked(nextBlocked);
    if (!r2) {
      setNotice(`Blocked: ${g.edgeLabel(eid)}. No safe route from here. Contact the warden.`);
      return;
    }
    setSession({ ...session, route: r2, idx: 0 });
    setNotice(`Blocked: ${g.edgeLabel(eid)}. New route found; ${changed} classes elsewhere were re-planned.`);
  };

  const clearBlocks = () => { setBlocked([]); setNotice('Blocks cleared. Plans recomputed.'); };

  // ---- position fix (what scanning a QR waypoint does)
  const locateAt = (nodeId: string) => {
    if (!session) return;
    const r = locate(g, session.route, nodeId, scenario, { blocks, load: current.edgeLoad, planLoad: current.load, headcount: session.headcount });
    const label = waypointLabel(g.node(nodeId));
    setWhereOpen(false);
    if (!r) { setNotice(`You are at ${label}, but there is no safe route from here. Contact the warden.`); return; }
    setSession({ ...session, route: r.route, idx: r.idx });
    setFloor(g.node(nodeId).floor);
    setNotice(r.rerouted ? `Position set to ${label}. You were off the planned route, so a new route was found.` : `Position set to ${label}.`);
  };

  // ---- roll-call
  const rc = session ? calls[session.room] : undefined;
  const updateCall = (room: string, fn: (r: RollCall) => RollCall) => setCalls((c) => (c[room] ? { ...c, [room]: fn(c[room]) } : c));
  const startRollcall = () => session && setCalls((c) => (c[session.room] ? c : { ...c, [session.room]: newRollCall(session.room, session.headcount) }));
  const saveRoster = () => {
    if (!session) return;
    const pupils = parseRoster(rosterText);
    if (!pupils.length) { setNotice('The roster is empty. Paste one name per line.'); return; }
    updateCall(session.room, (r) => withRoster(r, pupils));
    setEditRoster(false);
    setNotice(`Roster saved: ${pupils.length} names. All marks were reset.`);
  };
  const reportBody = reportText(calls, (id) => g.node(id).name, `Roll-call report: ${scenario.label} drill`);
  const shareReport = async () => {
    try { await Share.share({ message: reportBody }); } catch { setNotice('Sharing is not available here. Copy the report text shown on screen.'); }
  };
  const clearAllCalls = () => {
    if (!confirmClear) { setConfirmClear(true); return; }
    setCalls({}); setConfirmClear(false); setEditRoster(false); setNotice('All roll-calls cleared for a new drill.');
  };

  // ---- drawing helpers
  const selColor = session ? AP_COLOR[session.route.target] ?? C.navy : C.navy;
  const doneNodes = session ? session.route.nodes.slice(0, session.idx + 1) : [];
  const todoNodes = session ? session.route.nodes.slice(session.idx) : [];
  const stepNodes = session && stepNow >= 0 ? session.route.nodes.slice(steps[stepNow].fromIdx, steps[stepNow].toIdx + 1) : [];
  const herePos = session ? g.node(session.route.nodes[session.idx]) : null;

  return (
    <SafeAreaView style={s.root}>
      <StatusBar style="light" />
      <View style={s.header}>
        <Text style={s.h1}>Evacuation Navigator</Text>
        <Text style={s.sub}>KVS G+2 school · works offline · assembly points are placeholders</Text>
      </View>
      <ScrollView contentContainerStyle={s.body}>
        <View style={s.row}>
          {Object.values(SCENARIOS).map((sn) => (
            <Pressable key={sn.name} onPress={() => switchScenario(sn.name)} accessibilityRole="button"
              style={[s.chip, scenarioKey === sn.name && s.chipOn]}>
              <Text style={[s.chipTx, scenarioKey === sn.name && s.chipTxOn]}>{sn.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.desc}>{scenario.description}</Text>

        <View style={s.stats}>
          <View style={s.stat}>
            <Text style={[s.statN, current.shortfall > 0 && { color: C.red }]} numberOfLines={1}>{totalPupils - current.shortfall}/{totalPupils}</Text>
            <Text style={s.statL}>people placed</Text>
          </View>
          <View style={s.stat}>
            <Text style={s.statN} numberOfLines={1}>{worst ? fmtShort(worst.seconds) : '-'}</Text>
            <Text style={s.statL}>busiest door or stair{worst ? `: ${worst.persons} people` : ''}</Text>
          </View>
          <View style={s.stat}>
            <Text style={[s.statN, blocked.length > 0 && { color: C.red }]}>{blocked.length}</Text>
            <Text style={s.statL}>blocked paths</Text>
            {blocked.length > 0 && <Pressable onPress={clearBlocks}><Text style={s.link}>Clear blocks</Text></Pressable>}
          </View>
        </View>
        {worst && <Text style={s.small}>Busiest: {g.edgeLabel(worst.edgeId)}</Text>}
        {current.shortfall > 0 && (
          <Text style={s.warn}>{current.shortfall} people have no safe assembly point in this scenario ({current.unassigned[0].reason}). Placeholder site data: define the real shelters.</Text>
        )}

        <View style={s.row}>
          {FLOOR_PLANS.map((fp) => (
            <Pressable key={fp.floor} onPress={() => setFloor(fp.floor)} accessibilityRole="tab" style={[s.tab, floor === fp.floor && s.tabOn]}>
              <Text style={[s.tabTx, floor === fp.floor && s.tabTxOn]}>{fp.short}</Text>
            </Pressable>
          ))}
          {!wide && (
            <Pressable onPress={() => setZoom(!zoom)} style={[s.chip, zoom && s.chipOn, { marginLeft: 'auto' }]} accessibilityRole="button">
              <Text style={[s.chipTx, zoom && s.chipTxOn]}>{zoom ? 'Fit plan' : 'Zoom plan'}</Text>
            </Pressable>
          )}
          <Pressable onPress={() => setShowAll(!showAll)} style={[s.chip, showAll && s.chipOn, wide && { marginLeft: 'auto' }]}>
            <Text style={[s.chipTx, showAll && s.chipTxOn]}>All routes</Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View style={{ width: planW, height: planH }}>
            <Image source={planDef.image} style={{ width: planW, height: planH }} resizeMode="stretch" accessibilityLabel={`${planDef.label} plan`} />
            <Svg width={planW} height={planH} viewBox={`0 0 ${IMG_W} ${IMG_H}`} style={StyleSheet.absoluteFill}>
              {showAll && current.assignments.map((a) =>
                runs(g, a.route.nodes, floor, px).map((pts, i) => (
                  <Polyline key={`${a.room}-${i}`} points={pts} fill="none" stroke={AP_COLOR[a.assembly] ?? C.navy}
                    strokeWidth={4} strokeOpacity={0.3} strokeLinecap="round" strokeLinejoin="round" />
                )))}
              {session && runs(g, doneNodes, floor, px).map((pts, i) => (
                <Polyline key={`d${i}`} points={pts} fill="none" stroke="#8a929c" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
              ))}
              {session && runs(g, todoNodes, floor, px).map((pts, i) => (
                <G key={`t${i}`}>
                  <Polyline points={pts} fill="none" stroke="#fff" strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" />
                  <Polyline points={pts} fill="none" stroke={selColor} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
                </G>
              ))}
              {session && !arrived && runs(g, stepNodes, floor, px).map((pts, i) => (
                <Polyline key={`s${i}`} points={pts} fill="none" stroke={C.orange} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
              ))}
              {[...blocks.edges].map((eid) => {
                const e = g.edges.get(eid)!;
                const a = g.node(e.u), b = g.node(e.v);
                if (a.floor === floor && b.floor === floor) {
                  const [x1, y1] = px(a.local_xy), [x2, y2] = px(b.local_xy);
                  return <Polyline key={eid} points={`${x1},${y1} ${x2},${y2}`} stroke={C.red} strokeWidth={9} strokeDasharray="14 8" />;
                }
                if (a.floor === floor || b.floor === floor) {
                  const [x, y] = px((a.floor === floor ? a : b).local_xy);
                  return (
                    <G key={eid}>
                      <Rect x={x - 68} y={y + 14} width={136} height={26} rx={6} fill={C.red} />
                      <SvgText x={x} y={y + 32} fontSize={15} fontWeight="bold" fill="#fff" textAnchor="middle">STAIR BLOCKED</SvgText>
                    </G>
                  );
                }
                return null;
              })}
              {rooms.map((n) => {
                const [x, y] = px(n.local_xy);
                return (
                  <G key={n.id}>
                    <Rect x={x - 15} y={y - 11} width={30} height={22} rx={6} fill={unplacedIds.has(n.id) ? C.red : session?.room === n.id ? C.orange : C.navy} />
                    <SvgText x={x} y={y + 5} fontSize={14} fontWeight="bold" fill="#fff" textAnchor="middle">{n.occupants}</SvgText>
                  </G>
                );
              })}
              {['W', 'E'].map((side) => {
                if (floor === 0) return null;
                const sid = `ST_${side}_${floor}`;
                const n = g.node(sid);
                const carried = current.edgeLoad[`ST_${side}_${floor - 1}--${sid}`] ?? 0;
                const [x, y] = px(n.local_xy);
                return (
                  <G key={sid}>
                    <Rect x={x - 34} y={y - 13} width={68} height={26} rx={6} fill="#ffe9a8" stroke="#7a0000" strokeWidth={1.5} />
                    <SvgText x={x} y={y + 6} fontSize={15} fontWeight="bold" fill="#7a0000" textAnchor="middle">↓ {carried}</SvgText>
                  </G>
                );
              })}
              {herePos && herePos.floor === floor && (() => {
                const [x, y] = px(herePos.local_xy);
                return (
                  <G>
                    <Circle cx={x} cy={y} r={17} fill="#fff" stroke={C.orange} strokeWidth={5} />
                    <Circle cx={x} cy={y} r={6} fill={C.orange} />
                    <SvgText x={x} y={y - 24} fontSize={16} fontWeight="bold" fill={C.orange} textAnchor="middle">YOU</SvgText>
                  </G>
                );
              })()}
            </Svg>
          </View>
        </ScrollView>
        <Text style={s.small}>Navy badges: people in the room. Yellow badges: people coming down each stair. Red: no safe route.</Text>

        {notice && <View style={s.notice}><Text style={s.noticeTx}>{notice}</Text></View>}

        <Text style={s.h2}>Choose your room ({planDef.label})</Text>
        <View style={s.wrap}>
          {rooms.map((n) => (
            <Pressable key={n.id} onPress={() => pickRoom(n.id)} accessibilityRole="button"
              style={[s.room, session?.room === n.id && s.roomOn, unplacedIds.has(n.id) && s.roomBad]}>
              <Text style={[s.roomTx, session?.room === n.id && { color: '#fff' }]}>{n.name}</Text>
              <Text style={[s.roomSub, session?.room === n.id && { color: '#ffe3d1' }]}>{n.occupants} people</Text>
            </Pressable>
          ))}
        </View>

        {session && (
          <View style={s.card}>
            <Text style={s.h2}>{g.node(session.room).name}: {session.headcount} people</Text>
            <Text style={s.small}>
              To {g.node(session.route.target).name} · {Math.round(session.route.distanceM)} m · about {fmtTime(session.route.walkS)} walking
            </Text>
            {steps.map((st, i) => (
              <View key={i} style={[s.step, i === stepNow && s.stepNow, i < stepNow && { opacity: 0.45 }]}>
                <Text style={[s.stepN, i === stepNow && { color: C.orange }]}>{i + 1}</Text>
                <Text style={[s.stepTx, i === stepNow && { fontWeight: '700' }]}>{st.text}</Text>
              </View>
            ))}
            <View style={[s.step, arrived && s.stepNow]}>
              <Text style={s.stepN}>✓</Text>
              <Text style={[s.stepTx, arrived && { fontWeight: '700' }]}>{arrivalText(g, session.route)}</Text>
            </View>
            {arrived ? (
              <Text style={s.ok}>You have arrived at the assembly point. Do the roll-call below.</Text>
            ) : (
              <View style={s.row}>
                <Pressable onPress={next} style={[s.btn, { backgroundColor: C.navy }]} accessibilityRole="button"><Text style={s.btnTx}>Done, next step ›</Text></Pressable>
                <Pressable onPress={blockAhead} style={[s.btn, { backgroundColor: C.red }]} accessibilityRole="button"><Text style={s.btnTx}>Path blocked ahead</Text></Pressable>
                <Pressable onPress={() => setWhereOpen(!whereOpen)} style={[s.btn, { backgroundColor: C.teal }]} accessibilityRole="button"><Text style={s.btnTx}>Where am I?</Text></Pressable>
                {stepNow > 0 && <Pressable onPress={back} style={[s.btn, { backgroundColor: C.mute }]}><Text style={s.btnTx}>‹ Back</Text></Pressable>}
              </View>
            )}
            {whereOpen && (
              <View style={s.where}>
                <Text style={s.small}>Pick the place you are standing at (the same thing scanning its QR code does): {FLOOR_LABEL[floor]}</Text>
                <View style={s.wrap}>
                  {waypointNodes(g).filter((n) => n.floor === floor).map((n) => (
                    <Pressable key={n.id} onPress={() => locateAt(n.id)} style={s.room} accessibilityRole="button">
                      <Text style={s.roomTx}>{waypointLabel(n)}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
          </View>
        )}

        {session && (arrived || rc) && (
          <View style={s.card}>
            <Text style={s.h2}>Roll-call: {g.node(session.room).name}</Text>
            {!rc ? (
              <Pressable onPress={startRollcall} style={[s.btn, { backgroundColor: C.teal }]} accessibilityRole="button">
                <Text style={s.btnTx}>Start roll-call ({session.headcount} people)</Text>
              </Pressable>
            ) : (() => {
              const sm = summarize(rc);
              const missing = unaccounted(rc);
              return (
                <>
                  <Text style={[s.statN, { fontSize: 22 }]}>{sm.present}/{sm.total} present</Text>
                  <Text style={s.small}>{sm.missing} missing · {sm.unknown} not yet checked. Tap a name to cycle: unchecked, present, missing.</Text>
                  <View style={s.row}>
                    <Pressable onPress={() => updateCall(session.room, markRestPresent)} style={[s.btn, { backgroundColor: C.navy }]} accessibilityRole="button">
                      <Text style={s.btnTx}>Mark the rest present</Text>
                    </Pressable>
                    <Pressable onPress={() => { setRosterText(rc.pupils.map((p) => p.name).join('\n')); setEditRoster(!editRoster); }}
                      style={[s.btn, { backgroundColor: C.mute }]} accessibilityRole="button">
                      <Text style={s.btnTx}>Paste roster</Text>
                    </Pressable>
                  </View>
                  {editRoster && (
                    <View style={{ gap: 8 }}>
                      <TextInput multiline value={rosterText} onChangeText={setRosterText} style={s.input} placeholder="One name per line" accessibilityLabel="Class roster" />
                      <Pressable onPress={saveRoster} style={[s.btn, { backgroundColor: C.teal, alignSelf: 'flex-start' }]} accessibilityRole="button">
                        <Text style={s.btnTx}>Save roster (resets marks)</Text>
                      </Pressable>
                    </View>
                  )}
                  <View style={s.wrap}>
                    {rc.pupils.map((p) => (
                      <Pressable key={p.id} onPress={() => updateCall(session.room, (r) => cyclePupil(r, p.id))} accessibilityRole="button"
                        accessibilityLabel={`${p.name}: ${p.status}`}
                        style={[s.pupil, p.status === 'present' && s.pupilOk, p.status === 'missing' && s.pupilBad]}>
                        <Text style={[s.pupilTx, p.status !== 'unknown' && { color: '#fff' }]}>{p.status === 'present' ? '✓ ' : p.status === 'missing' ? '✕ ' : ''}{p.name}</Text>
                      </Pressable>
                    ))}
                  </View>
                  {sm.complete && sm.missing === 0 && <Text style={s.ok}>All {sm.total} accounted for.</Text>}
                  {sm.missing > 0 && (
                    <Text style={s.warn}>{sm.missing} missing: {missing.filter((p) => p.status === 'missing').map((p) => p.name).join(', ')}. Tell the warden and fire officer now.</Text>
                  )}
                </>
              );
            })()}
          </View>
        )}

        {Object.keys(calls).length > 0 && (
          <View style={s.card}>
            <Text style={s.h2}>Roll-calls on this phone</Text>
            <Text selectable style={s.report}>{reportBody}</Text>
            <View style={s.row}>
              <Pressable onPress={shareReport} style={[s.btn, { backgroundColor: C.navy }]} accessibilityRole="button"><Text style={s.btnTx}>Share report</Text></Pressable>
              <Pressable onPress={clearAllCalls} style={[s.btn, { backgroundColor: confirmClear ? C.red : C.mute }]} accessibilityRole="button">
                <Text style={s.btnTx}>{confirmClear ? 'Tap again to clear all' : 'New drill (clear all)'}</Text>
              </Pressable>
            </View>
            <Text style={s.small}>Shown from this phone only. Combining several phones needs the sync feature, which is not built yet.</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { backgroundColor: C.navy, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 4, borderBottomColor: C.orange },
  h1: { color: '#fff', fontSize: 22, fontWeight: '800' },
  sub: { color: '#b9c7d8', fontSize: 12, marginTop: 2 },
  body: { padding: 12, paddingBottom: 48, gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1.5, borderColor: C.navy, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#fff' },
  chipOn: { backgroundColor: C.navy },
  chipTx: { color: C.navy, fontWeight: '700' },
  chipTxOn: { color: '#fff' },
  desc: { color: C.mute, fontSize: 13 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: C.card, borderRadius: 10, padding: 10, borderWidth: 1, borderColor: C.line },
  statN: { fontSize: 17, fontWeight: '800', color: C.navy },
  statL: { fontSize: 11, color: C.mute, marginTop: 2 },
  link: { color: C.red, fontWeight: '700', fontSize: 12, marginTop: 4 },
  small: { fontSize: 12, color: C.mute },
  warn: { backgroundColor: '#fde8e8', color: '#8a1111', padding: 10, borderRadius: 8, fontSize: 13 },
  tab: { paddingHorizontal: 16, paddingVertical: 9, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: C.orange },
  tabTx: { fontWeight: '700', color: C.mute, fontSize: 15 },
  tabTxOn: { color: C.navy },
  notice: { backgroundColor: '#fff4d6', borderLeftWidth: 5, borderLeftColor: C.orange, padding: 10, borderRadius: 6 },
  noticeTx: { color: C.ink, fontSize: 14 },
  h2: { fontSize: 16, fontWeight: '800', color: C.navy, marginTop: 4 },
  room: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  roomOn: { backgroundColor: C.orange, borderColor: C.orange },
  roomBad: { borderColor: C.red, borderWidth: 2 },
  roomTx: { fontWeight: '700', color: C.ink, fontSize: 13 },
  roomSub: { fontSize: 11, color: C.mute },
  card: { backgroundColor: C.card, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: C.line, gap: 6 },
  step: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 6, paddingHorizontal: 8, borderRadius: 8 },
  stepNow: { backgroundColor: '#fff0e6', borderWidth: 1.5, borderColor: C.orange },
  stepN: { width: 22, fontWeight: '800', color: C.mute, fontSize: 15 },
  stepTx: { flex: 1, color: C.ink, fontSize: 15 },
  btn: { borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  btnTx: { color: '#fff', fontWeight: '800', fontSize: 15 },
  ok: { color: '#0b6b3a', fontWeight: '700', marginTop: 6 },
  where: { backgroundColor: '#eef7f6', borderRadius: 8, padding: 10, gap: 8, borderWidth: 1, borderColor: C.teal },
  pupil: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: C.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, minWidth: 92 },
  pupilOk: { backgroundColor: '#1e8a4c', borderColor: '#1e8a4c' },
  pupilBad: { backgroundColor: C.red, borderColor: C.red },
  pupilTx: { color: C.ink, fontWeight: '600', fontSize: 13, textAlign: 'center' },
  input: { minHeight: 120, borderWidth: 1, borderColor: C.line, borderRadius: 8, padding: 10, backgroundColor: '#fff', fontSize: 14, textAlignVertical: 'top' },
  report: { fontFamily: 'monospace', fontSize: 12, color: C.ink, backgroundColor: '#f7f6f1', padding: 10, borderRadius: 6 },
});
