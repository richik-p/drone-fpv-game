"""Axes.

The game's world is X east, Y up, Z south and its body is X right, Y up, Z
back. Here the world is x east, y north, z up (ENU) and the body is x forward,
y left, z up (FLU). Both changes are plain rotations.
"""

from __future__ import annotations

import math

import numpy as np

#: Rows are the ENU axes written in the game's world axes, and the FLU axes in the game's body axes.
A_WORLD = np.array([[1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]])
A_BODY = np.array([[0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])


def world_to_enu(v):
    v = np.asarray(v, dtype=float)
    return np.stack([v[..., 0], -v[..., 2], v[..., 1]], axis=-1)


def enu_to_world(v):
    v = np.asarray(v, dtype=float)
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], axis=-1)


def body_to_flu(v):
    v = np.asarray(v, dtype=float)
    return np.stack([-v[..., 2], -v[..., 0], v[..., 1]], axis=-1)


def flu_to_body(v):
    v = np.asarray(v, dtype=float)
    return np.stack([-v[..., 1], v[..., 2], -v[..., 0]], axis=-1)


def quat_to_matrix(q):
    """Rotation matrix of a scalar-first unit quaternion (body to world). Works on arrays of quaternions."""
    q = np.asarray(q, dtype=float)
    w, x, y, z = q[..., 0], q[..., 1], q[..., 2], q[..., 3]
    m = np.empty(q.shape[:-1] + (3, 3))
    m[..., 0, 0] = 1 - 2 * (y * y + z * z)
    m[..., 0, 1] = 2 * (x * y - w * z)
    m[..., 0, 2] = 2 * (x * z + w * y)
    m[..., 1, 0] = 2 * (x * y + w * z)
    m[..., 1, 1] = 1 - 2 * (x * x + z * z)
    m[..., 1, 2] = 2 * (y * z - w * x)
    m[..., 2, 0] = 2 * (x * z - w * y)
    m[..., 2, 1] = 2 * (y * z + w * x)
    m[..., 2, 2] = 1 - 2 * (x * x + y * y)
    return m


def matrix_to_quat(m):
    """Scalar-first unit quaternion of a rotation matrix."""
    m = np.asarray(m, dtype=float)
    t = m[0, 0] + m[1, 1] + m[2, 2]
    if t > 0:
        s = math.sqrt(t + 1.0) * 2
        q = [0.25 * s, (m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s]
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2
        q = [(m[2, 1] - m[1, 2]) / s, 0.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s]
    elif m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2
        q = [(m[0, 2] - m[2, 0]) / s, (m[0, 1] + m[1, 0]) / s, 0.25 * s, (m[1, 2] + m[2, 1]) / s]
    else:
        s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2
        q = [(m[1, 0] - m[0, 1]) / s, (m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, 0.25 * s]
    q = np.array(q)
    return q / np.linalg.norm(q)


def game_quat_to_robotics(q_xyzw):
    """The game's attitude quaternion (x, y, z, w; its body to its world) as scalar-first FLU body to ENU world."""
    x, y, z, w = (float(v) for v in q_xyzw)
    r_game = quat_to_matrix([w, x, y, z])
    return matrix_to_quat(A_WORLD @ r_game @ A_BODY.T)


def robotics_quat_to_game(q_wxyz):
    """And back: returns (x, y, z, w)."""
    r = quat_to_matrix(q_wxyz)
    q = matrix_to_quat(A_WORLD.T @ r @ A_BODY)
    return np.array([q[1], q[2], q[3], q[0]])


def quat_angle(a, b):
    """Angle between two attitudes (rad). Works on arrays."""
    a = np.asarray(a, dtype=float)
    b = np.asarray(b, dtype=float)
    d = np.abs(np.sum(a * b, axis=-1))
    return 2 * np.arccos(np.clip(d, -1.0, 1.0))


def yaw_of(q):
    """Heading of the nose about z from the x axis (rad)."""
    m = quat_to_matrix(q)
    return np.arctan2(m[..., 1, 0], m[..., 0, 0])
