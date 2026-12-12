import numpy as np

from sticktime import frames


def test_axes_are_plain_rotations():
    for a in (frames.A_WORLD, frames.A_BODY):
        assert np.allclose(a @ a.T, np.eye(3))
        assert np.isclose(np.linalg.det(a), 1.0)


def test_there_and_back():
    v = np.array([1.0, 2.0, 3.0])
    assert np.allclose(frames.enu_to_world(frames.world_to_enu(v)), v)
    assert np.allclose(frames.flu_to_body(frames.body_to_flu(v)), v)
    assert np.allclose(frames.world_to_enu(v), frames.A_WORLD @ v)
    assert np.allclose(frames.body_to_flu(v), frames.A_BODY @ v)


def test_quaternions_follow_the_axes():
    rng = np.random.default_rng(3)
    for _ in range(40):
        q = rng.normal(size=4)
        q /= np.linalg.norm(q)  # the game's order: x, y, z, w
        r = frames.game_quat_to_robotics(q)
        body = rng.normal(size=3)
        via_game = frames.world_to_enu(frames.quat_to_matrix([q[3], q[0], q[1], q[2]]) @ body)
        via_robotics = frames.quat_to_matrix(r) @ frames.body_to_flu(body)
        assert np.allclose(via_game, via_robotics, atol=1e-12)
        back = frames.robotics_quat_to_game(r)
        assert np.isclose(abs(back @ q), 1.0)


def test_level_and_facing_north():
    r = frames.game_quat_to_robotics([0, 0, 0, 1])
    nose = frames.quat_to_matrix(r)[:, 0]
    assert np.allclose(nose, [0, 1, 0], atol=1e-12)
    assert np.isclose(frames.yaw_of(r), np.pi / 2)
