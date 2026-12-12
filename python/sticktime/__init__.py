"""Sticktime's aircraft in MuJoCo, and tools for using flights recorded in the game.

See ../README.md. Everything here works in robotics axes: the world is x east,
y north, z up; the body is x forward, y left, z up; quaternions are scalar first.
"""

__all__ = ["frames", "aircraft", "model", "controller", "mj", "dataset", "env", "track"]
