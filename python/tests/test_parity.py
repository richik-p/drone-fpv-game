"""The MuJoCo model against the game's own simulator."""

import json

import numpy as np

from sticktime import aircraft, parity
from sticktime.mj import MjQuad
from sticktime.model import Mulberry32


def test_the_full_model_flies_what_the_game_flies(demo):
    rows = parity.report(demo / "parity")
    assert len(rows) >= 15
    for r in rows:
        for how in ("motors", "command"):
            assert r[how]["pos_max"] < parity.TOLERANCE_M, (r["case"], how, r[how])
            assert r[how]["att_max"] < parity.TOLERANCE_RAD, (r["case"], how, r[how])
            assert r[how]["rotor_max"] < 1e-3, (r["case"], how, r[how])
    # Several aircraft, a fast one among the flights, and some that meet their own wake.
    assert len({r["case"].split("/")[0] for r in rows}) >= 4
    assert max(r["top_speed"] for r in rows) > 30
    assert any(r["wash"] for r in rows)


def test_a_plainer_model_does_not(demo):
    """The check has teeth: take the aerodynamics out and the same flights come apart."""
    rows = parity.report(demo / "parity", only="sprint")
    assert rows
    for r in rows:
        assert r["plain"]["pos_end"] > 50, r


def test_the_random_numbers_are_the_games():
    # The first values of the game's generator from its seed, printed by the JavaScript itself.
    g = Mulberry32(1234567)
    assert [g() for _ in range(4)] == [0.6074679309967905, 0.19144689152017236, 0.43751312675885856, 0.3372786734253168]


def test_the_model_holds_a_hover_and_lands_on_the_ground(demo):
    ac = aircraft.load(demo / "parity" / "freestyle5.json")
    q = MjQuad(ac)
    q.reset(pos=(0, 0, 2), rotors=np.full(4, ac.hover_omega))
    for _ in range(1500):
        q.step_ctbr(ac.gravity, (0, 0, 0))
    # It does not hold exactly (a fresh battery is above the nominal voltage), but it is a hover, not a fall.
    assert abs(q.vel[2]) < 3
    assert np.linalg.norm(q.w) < 0.05
    # Motors off: it falls, meets the ground, and stays on it.
    q.armed = False
    for _ in range(3000):
        q.step((0, 0, 0), 0.0)
    assert q.touching
    assert -0.05 < q.pos[2] < 0.2
    assert np.linalg.norm(q.vel) < 0.3


def test_the_aircraft_file_reads(demo):
    card = json.loads((demo / "parity" / "whoop.json").read_text())
    ac = aircraft.from_card(card)
    assert ac.rotors == 4
    assert np.isclose(ac.throttle_for(ac.collective(0.4)), 0.4)
    assert 0.2 < ac.hover_throttle < 0.7
