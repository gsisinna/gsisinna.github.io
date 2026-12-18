---
title: "UR5e web simulator"
summary: "A Universal Robots UR5e with a Robotiq 2F-85 gripper that picks and stacks boxes in the browser, built from the open ROS-Industrial robot descriptions."
year: "2026"
status: "active"
featured: true
order: 0
role: "Design and development"
stack: ["TypeScript", "three.js", "URDF / MJCF", "meshoptimizer", "node:test"]
highlights:
  - "Robot model converted from MJCF to a 360 KiB GLB (from 34 MB), keeping joint frames and collision capsules"
  - "Closed-form UR5e inverse kinematics and the gripper's four-bar linkage, verified against the model in tests"
  - "Pick-and-place planner and box physics that run headless in node:test, with a 2D canvas fallback on the page"
links:
  repo: "https://github.com/gsisinna/gsisinna.github.io/tree/main/src/scripts/robot"
  demo: "https://gsisinna.github.io/"
  post: "a-real-ur5e-on-my-home-page"
image: "/images/covers/a-real-ur5e-on-my-home-page.webp"
imageAlt: "The UR5e simulator: a Universal Robots arm with a Robotiq gripper stacking orange boxes on a grid floor"
---
