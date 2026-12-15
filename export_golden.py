"""export_golden.py: dump the Python router's results so the TypeScript port can be tested against them.

Usage: python export_golden.py   ->  evac-app/tests/golden.json
"""
import json
from pathlib import Path

from evac_router import SCENARIOS, SchoolGraph

HERE = Path(__file__).parent
OUT = HERE / "evac-app" / "tests" / "golden.json"


def dump(sg, plan):
    return {
        "assignments": [
            {"room": a.classroom, "occupants": a.occupants, "assembly": a.assembly,
             "distance_m": a.route.distance_m, "walk_s": a.route.walk_s, "cost_s": a.route.cost_s,
             "nodes": a.route.nodes}
            for a in plan.assignments],
        "unassigned": [{"room": u.classroom, "reason": u.reason} for u in plan.unassigned],
        "load": {k: list(v) for k, v in plan.load.items()},
        "bottlenecks": [[sec, eid, n] for sec, eid, n, _, _ in sg.bottlenecks(plan, 8)],
    }


def main():
    sg = SchoolGraph(str(HERE / "kvs_school.geojson"))
    golden = {"scenarios": {}, "blocked": {}, "directions": {}}
    for name, sc in SCENARIOS.items():
        golden["scenarios"][name] = dump(sg, sg.plan(sc, congestion=True))
    # no-congestion variant for one scenario
    golden["scenarios"]["fire_nocong"] = dump(sg, sg.plan(SCENARIOS["fire"], congestion=False))

    sg.block_edge("ST_W_0--ST_W_1")
    blocked = sg.plan(SCENARIOS["fire"], congestion=True)
    golden["blocked"]["fire_west_stair"] = dump(sg, blocked)
    golden["directions"]["fire_west_stair_F2_S1"] = sg.describe(next(a for a in blocked.assignments if a.classroom == "F2_S1").route)
    sg.clear_blocks()
    base = sg.plan(SCENARIOS["fire"], congestion=True)
    golden["directions"]["fire_F2_S1"] = sg.describe(next(a for a in base.assignments if a.classroom == "F2_S1").route)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(golden), encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
