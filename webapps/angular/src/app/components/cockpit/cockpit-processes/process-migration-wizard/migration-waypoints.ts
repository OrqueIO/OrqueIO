/**
 * Pure functions for managing migration arrow waypoints.
 *
 * This module provides a waypoint-based model for migration arrows,
 * replacing the previous 2-parameter model (midOffset/bridgeY).
 *
 * ARCHITECTURE:
 * - All functions are pure (no side effects, no Angular dependencies)
 * - Uses diagram-js ManhattanLayout for orthogonal routing
 * - Waypoints are stored as Point[] (list of passage points)
 * - Supports repair/reconnection when shapes move
 *
 * NO ANGULAR, NO DOM - PURE LOGIC ONLY
 */

import * as ManhattanLayout from 'diagram-js/lib/layout/ManhattanLayout';
import { buildOrthogonalRoute, routeToPath as existingRouteToPath, sidePoint as existingSidePoint } from './migration-arrow-route';

export type Side = 'top' | 'right' | 'bottom' | 'left';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Segment {
  index: number;
  a: Point;
  b: Point;
  orientation: 'horizontal' | 'vertical';
  length: number;
}

/**
 * @param sourceRect
 * @param targetRect
 * @param startSide
 * @param startT
 * @param endSide
 * @param endT
 * @param sourceParentRects
 * @param targetParentRects
 * @returns
 */
export function initialWaypoints(
  sourceRect: Rect,
  targetRect: Rect,
  startSide: Side = 'right',
  startT: number = 0.5,
  endSide: Side = 'left',
  endT: number = 0.5,
  sourceParentRects: Rect[] = [],
  targetParentRects: Rect[] = []
): Point[] {

  const sourceBox = {
    x: sourceRect.left,
    y: sourceRect.top,
    width: sourceRect.width,
    height: sourceRect.height
  };

  const targetBox = {
    x: targetRect.left,
    y: targetRect.top,
    width: targetRect.width,
    height: targetRect.height
  };

  const waypoints = ManhattanLayout.connectRectangles(sourceBox, targetBox);

  let result = cleanWaypoints(waypoints);

  rebuildEnd(result, true, sourceRect, startSide, startT, sourceParentRects);
  rebuildEnd(result, false, targetRect, endSide, endT, targetParentRects);

  return normalizeToPerimeter(result, sourceRect, targetRect);
}

/**
 * @param points
 * @param isStart
 * @param rect
 * @param side
 * @param t
 * @param parentRects
 */
function rebuildEnd(
  points: Point[],
  isStart: boolean,
  rect: Rect,
  side: Side,
  t: number,
  parentRects: Rect[] = []
): void {
  if (points.length < 2) return;

  const endpointIdx = isStart ? 0 : points.length - 1;
  const neighborIdx = isStart ? 1 : points.length - 2;
  const endpoint = dockPoint(rect, side, t);
  points[endpointIdx] = endpoint;

  const neighbor = points[neighborIdx];
  let newNeighbor: Point;

  if (side === 'top' || side === 'bottom') {
    const clearanceY = calculateClearanceY(rect, side, parentRects);
    newNeighbor = {
      x: endpoint.x,
      y: clearanceY !== null ? clearanceY : neighbor.y
    };
  } else {
    newNeighbor = { x: neighbor.x, y: endpoint.y };
  }

  const adjacentIdx = isStart ? 2 : points.length - 3;
  if (adjacentIdx >= 0 && adjacentIdx < points.length) {
    const adjacent = points[adjacentIdx];
    const dx = Math.abs(adjacent.x - newNeighbor.x);
    const dy = Math.abs(adjacent.y - newNeighbor.y);
    const isOrthogonal = (dx < 0.01 || dy < 0.01);

    if (!isOrthogonal) {
      if (isStart) {
        points.splice(1, 0, newNeighbor);
      } else {
        points.splice(neighborIdx + 1, 0, newNeighbor);
      }
    } else {
      points[neighborIdx] = newNeighbor;
    }
  } else {
    points[neighborIdx] = newNeighbor;
  }
}

/**
 * Cleans waypoints by removing consecutive duplicates AND collinear points.
 * Preserves orthogonal structure and corners.
 *
 * @param points - Raw waypoints
 * @returns Cleaned waypoints (no duplicates, no redundant collinear points)
 */
export function cleanWaypoints(points: Point[]): Point[] {
  if (points.length <= 1) {
    return points;
  }

  // Step 1: Remove consecutive duplicates
  const noDuplicates: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = noDuplicates[noDuplicates.length - 1];
    const curr = points[i];
    if (Math.abs(curr.x - prev.x) > 0.01 || Math.abs(curr.y - prev.y) > 0.01) {
      noDuplicates.push(curr);
    }
  }

  if (noDuplicates.length <= 2) {
    return noDuplicates;
  }

  const noCollinear: Point[] = [noDuplicates[0]];
  for (let i = 1; i < noDuplicates.length - 1; i++) {
    const prev = noDuplicates[i - 1];
    const curr = noDuplicates[i];
    const next = noDuplicates[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;

    const cross = dx1 * dy2 - dy1 * dx2;
    const isCollinear = Math.abs(cross) < 0.01;

    if (!isCollinear) {
      noCollinear.push(curr);
    }
  }
  noCollinear.push(noDuplicates[noDuplicates.length - 1]);

  return noCollinear;
}

/**
 * Normalizes waypoints to ensure endpoints are on shape perimeters.
 *
 * INVARIANTS enforced:
 * - First point is on sourceRect perimeter (≤ 0.5px tolerance)
 * - Last point is on targetRect perimeter (≤ 0.5px tolerance)
 * - First and last segments are perpendicular to their anchor sides
 * - No segment passes through shape interiors
 * - All segments remain orthogonal (H or V)
 * - No duplicate or collinear points (via cleanWaypoints)
 *
 * Algorithm:
 * 1. Remove any interior points adjacent to endpoints
 * 2. For each endpoint, find intersection of first/last segment with shape perimeter
 * 3. If segment is shifted outside shape bounds, re-dock to nearest perimeter point
 *    and insert orthogonal bend to reach adjacent point
 * 4. Clean waypoints to remove duplicates/collinear points
 *
 * @param points - Current waypoints
 * @param sourceRect - Source shape rectangle
 * @param targetRect - Target shape rectangle
 * @returns Normalized waypoints with endpoints on perimeters
 */
/**
 * Converts side and t parameter to absolute point on rectangle perimeter.
 *
 * @param rect
 * @param side
 * @param t
 * @returns
 */
export function sideAndTToPoint(rect: Rect, side: Side, t: number): Point {
  switch (side) {
    case 'top':
      return { x: rect.left + rect.width * t, y: rect.top };
    case 'bottom':
      return { x: rect.left + rect.width * t, y: rect.top + rect.height };
    case 'left':
      return { x: rect.left, y: rect.top + rect.height * t };
    case 'right':
      return { x: rect.left + rect.width, y: rect.top + rect.height * t };
  }
}

export function normalizeToPerimeter(
  points: Point[],
  sourceRect: Rect,
  targetRect: Rect,
  startSide?: Side,
  startT?: number,
  endSide?: Side,
  endT?: number
): Point[] {
  if (points.length < 2) {
    return points;
  }

  let result = [...points];
  const originalLength = result.length;

  const isInside = (p: Point, rect: Rect): boolean => {
    const EPSILON = 0.5;
    return (
      p.x > rect.left + EPSILON &&
      p.x < rect.left + rect.width - EPSILON &&
      p.y > rect.top + EPSILON &&
      p.y < rect.top + rect.height - EPSILON
    );
  };

  const isOnPerimeter = (p: Point, rect: Rect): boolean => {
    const EPSILON = 0.5;
    const onLeft = Math.abs(p.x - rect.left) < EPSILON;
    const onRight = Math.abs(p.x - (rect.left + rect.width)) < EPSILON;
    const onTop = Math.abs(p.y - rect.top) < EPSILON;
    const onBottom = Math.abs(p.y - (rect.top + rect.height)) < EPSILON;

    const inXRange = p.x >= rect.left - EPSILON && p.x <= rect.left + rect.width + EPSILON;
    const inYRange = p.y >= rect.top - EPSILON && p.y <= rect.top + rect.height + EPSILON;

    return ((onLeft || onRight) && inYRange) || ((onTop || onBottom) && inXRange);
  };

  const nearestPerimeterPoint = (p: Point, rect: Rect): Point => {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = p.x - cx;
    const dy = p.y - cy;

    const sides = [
      { side: 'top' as Side, point: { x: p.x, y: rect.top } },
      { side: 'bottom' as Side, point: { x: p.x, y: rect.top + rect.height } },
      { side: 'left' as Side, point: { x: rect.left, y: p.y } },
      { side: 'right' as Side, point: { x: rect.left + rect.width, y: p.y } }
    ];

    let nearest = sides[0];
    let minDist = Number.MAX_VALUE;

    for (const s of sides) {
      const d = Math.sqrt(
        Math.pow(s.point.x - p.x, 2) + Math.pow(s.point.y - p.y, 2)
      );
      if (d < minDist) {
        minDist = d;
        nearest = s;
      }
    }

    if (nearest.side === 'top' || nearest.side === 'bottom') {
      return {
        x: Math.max(rect.left, Math.min(rect.left + rect.width, nearest.point.x)),
        y: nearest.point.y
      };
    } else {
      return {
        x: nearest.point.x,
        y: Math.max(rect.top, Math.min(rect.top + rect.height, nearest.point.y))
      };
    }
  };

  while (result.length > 2 && isInside(result[1], sourceRect)) {
    result.splice(1, 1);
    if (result.length >= 2) {
      const dx = Math.abs(result[1].x - result[0].x);
      const dy = Math.abs(result[1].y - result[0].y);
      if (dx > 0.01 && dy > 0.01) {
        const corner: Point = { x: result[0].x, y: result[1].y };
        if (!isInside(corner, sourceRect) && !isInside(corner, targetRect)) {
          result.splice(1, 0, corner);
        } else {
          const altCorner: Point = { x: result[1].x, y: result[0].y };
          if (!isInside(altCorner, sourceRect) && !isInside(altCorner, targetRect)) {
            result.splice(1, 0, altCorner);
          }
        }
      }
    }
  }

  while (result.length > 2 && isInside(result[result.length - 2], targetRect)) {
    const removedIdx = result.length - 2;
    result.splice(removedIdx, 1);
    if (result.length >= 2) {
      const lastIdx = result.length - 1;
      const secondLastIdx = result.length - 2;
      const dx = Math.abs(result[lastIdx].x - result[secondLastIdx].x);
      const dy = Math.abs(result[lastIdx].y - result[secondLastIdx].y);
      if (dx > 0.01 && dy > 0.01) {
        const corner: Point = { x: result[secondLastIdx].x, y: result[lastIdx].y };
        if (!isInside(corner, sourceRect) && !isInside(corner, targetRect)) {
          result.splice(lastIdx, 0, corner);
        } else {
          const altCorner: Point = { x: result[lastIdx].x, y: result[secondLastIdx].y };
          if (!isInside(altCorner, sourceRect) && !isInside(altCorner, targetRect)) {
            result.splice(lastIdx, 0, altCorner);
          }
        }
      }
    }
  }

  if (result.length < 2) {
    if (startSide !== undefined && endSide !== undefined) {
      return [
        sideAndTToPoint(sourceRect, startSide, startT ?? 0.5),
        sideAndTToPoint(targetRect, endSide, endT ?? 0.5)
      ];
    }
    return initialWaypoints(sourceRect, targetRect);
  }

  const first = result[0];
  const second = result[1];

  const onStartPerimeter = isOnPerimeter(first, sourceRect);

  if (!onStartPerimeter) {
    const dx = Math.abs(second.x - first.x);
    const dy = Math.abs(second.y - first.y);
    const isVertical = dy > dx;

    if (isVertical) {
      // Vertical segment: intersect line x = first.x with top/bottom edge
      const x = first.x;
      const inXRange = x >= sourceRect.left && x <= sourceRect.left + sourceRect.width;

      if (inXRange) {
        // Choose top or bottom based on direction
        const goingUp = second.y < first.y;
        const newY = goingUp ? sourceRect.top : sourceRect.top + sourceRect.height;
        result[0] = { x, y: newY };
      } else {
        // Segment shifted outside: re-dock and insert bend
        const docked = nearestPerimeterPoint(first, sourceRect);
        result[0] = docked;

        // Insert orthogonal bend to reach second point
        if (Math.abs(docked.x - second.x) > 0.5) {
          result.splice(1, 0, { x: docked.x, y: second.y });
        } else if (Math.abs(docked.y - second.y) > 0.5) {
          result.splice(1, 0, { x: second.x, y: docked.y });
        }
      }
    } else {
      // Horizontal segment: intersect line y = first.y with left/right edge
      const y = first.y;
      const inYRange = y >= sourceRect.top && y <= sourceRect.top + sourceRect.height;

      if (inYRange) {
        // Choose left or right based on direction
        const goingLeft = second.x < first.x;
        const newX = goingLeft ? sourceRect.left : sourceRect.left + sourceRect.width;
        result[0] = { x: newX, y };
      } else {
        // Segment shifted outside: re-dock and insert bend
        const docked = nearestPerimeterPoint(first, sourceRect);
        result[0] = docked;

        // Insert orthogonal bend to reach second point
        if (Math.abs(docked.y - second.y) > 0.5) {
          result.splice(1, 0, { x: second.x, y: docked.y });
        } else if (Math.abs(docked.x - second.x) > 0.5) {
          result.splice(1, 0, { x: docked.x, y: second.y });
        }
      }
    }
  } else {
    // Endpoint IS on perimeter - adjust if segment not orthogonal OR if explicit side/t provided
    const dx = Math.abs(second.x - first.x);
    const dy = Math.abs(second.y - first.y);
    const isOrthogonal = (dx < 0.01 || dy < 0.01);

    const needsSideChange = startSide !== undefined && startT !== undefined;

    if (!isOrthogonal || needsSideChange) {
      const isVertical = dy > dx;

      if (isVertical) {
        const x = first.x;
        const inXRange = x >= sourceRect.left && x <= sourceRect.left + sourceRect.width;
        if (inXRange) {
          let targetSide: Side;
          let targetT: number;
          if (startSide !== undefined && startT !== undefined) {
            targetSide = startSide;
            targetT = startT;
          } else {
            const currentSide: Side = first.y <= sourceRect.top + 0.5 ? 'top' : 'bottom';
            const dockResult = dockSideFromNeighbor(sourceRect, second, currentSide);
            targetSide = dockResult.side;
            targetT = 0.5;
          }
          const newPoint = sideAndTToPoint(sourceRect, targetSide, targetT);
          result[0] = newPoint;
          if (originalLength === 2) {
            const bendPoint = (targetSide === 'top' || targetSide === 'bottom')
              ? { x: newPoint.x, y: second.y }
              : { x: second.x, y: newPoint.y };
            result.splice(1, 0, bendPoint);
          } else {
            result[1] = (targetSide === 'top' || targetSide === 'bottom')
              ? { x: newPoint.x, y: second.y }
              : { x: second.x, y: newPoint.y };
          }
        }
      } else {
        const y = first.y;
        const inYRange = y >= sourceRect.top && y <= sourceRect.top + sourceRect.height;
        if (inYRange) {
          let targetSide: Side;
          let targetT: number;
          if (startSide !== undefined && startT !== undefined) {
            targetSide = startSide;
            targetT = startT;
          } else {
            const currentSide: Side = first.x <= sourceRect.left + 0.5 ? 'left' : 'right';
            const dockResult = dockSideFromNeighbor(sourceRect, second, currentSide);
            targetSide = dockResult.side;
            targetT = 0.5;
          }
          const newPoint = sideAndTToPoint(sourceRect, targetSide, targetT);
          result[0] = newPoint;
          if (originalLength === 2) {
            const bendPoint = (targetSide === 'top' || targetSide === 'bottom')
              ? { x: newPoint.x, y: second.y }
              : { x: second.x, y: newPoint.y };
            result.splice(1, 0, bendPoint);
          } else {
            result[1] = (targetSide === 'top' || targetSide === 'bottom')
              ? { x: newPoint.x, y: second.y }
              : { x: second.x, y: newPoint.y };
          }
        }
      }
    }
  }

  const last = result[result.length - 1];
  const secondLast = result[result.length - 2];

  const onEndPerimeter = isOnPerimeter(last, targetRect);

  if (!onEndPerimeter) {
    const endDx = Math.abs(last.x - secondLast.x);
    const endDy = Math.abs(last.y - secondLast.y);
    const endIsVertical = endDy > endDx;

    if (endIsVertical) {
      const x = last.x;
      const inXRange = x >= targetRect.left && x <= targetRect.left + targetRect.width;

      if (inXRange) {
        const comingFromAbove = last.y > secondLast.y;
        const newY = comingFromAbove ? targetRect.top : targetRect.top + targetRect.height;
        result[result.length - 1] = { x, y: newY };
      } else {
        const docked = nearestPerimeterPoint(last, targetRect);
        result[result.length - 1] = docked;
        const insertIndex = result.length - 1;
        if (Math.abs(docked.x - secondLast.x) > 0.5) {
          result.splice(insertIndex, 0, { x: docked.x, y: secondLast.y });
        } else if (Math.abs(docked.y - secondLast.y) > 0.5) {
          result.splice(insertIndex, 0, { x: secondLast.x, y: docked.y });
        }
      }
    } else {
      const y = last.y;
      const inYRange = y >= targetRect.top && y <= targetRect.top + targetRect.height;

      if (inYRange) {
        const comingFromLeft = last.x > secondLast.x;
        const newX = comingFromLeft ? targetRect.left : targetRect.left + targetRect.width;
        result[result.length - 1] = { x: newX, y };
      } else {
        const docked = nearestPerimeterPoint(last, targetRect);
        result[result.length - 1] = docked;

        const insertIndex = result.length - 1;
        if (Math.abs(docked.y - secondLast.y) > 0.5) {
          result.splice(insertIndex, 0, { x: secondLast.x, y: docked.y });
        } else if (Math.abs(docked.x - secondLast.x) > 0.5) {
          result.splice(insertIndex, 0, { x: docked.x, y: secondLast.y });
        }
      }
    }
  } else {
    const endDx = Math.abs(last.x - secondLast.x);
    const endDy = Math.abs(last.y - secondLast.y);
    const endIsVertical = endDy > endDx;
    const endIsOrthogonal = (endDx < 0.01 || endDy < 0.01);
    const needsEndSideChange = endSide !== undefined && endT !== undefined;

    if (endIsOrthogonal && !needsEndSideChange) {
    } else if (endIsVertical) {
      const x = last.x;
      const inXRange = x >= targetRect.left && x <= targetRect.left + targetRect.width;
      if (inXRange) {
        let targetSide: Side;
        let targetT: number;
        if (endSide !== undefined && endT !== undefined) {
          targetSide = endSide;
          targetT = endT;
        } else {
          const currentSide: Side = last.y <= targetRect.top + 0.5 ? 'top' : 'bottom';
          const dockResult = dockSideFromNeighbor(targetRect, secondLast, currentSide);
          targetSide = dockResult.side;
          targetT = 0.5;
        }
        const newPoint = sideAndTToPoint(targetRect, targetSide, targetT);
        result[result.length - 1] = newPoint;
        if (originalLength === 2) {
          const bendPoint = (targetSide === 'top' || targetSide === 'bottom')
            ? { x: newPoint.x, y: secondLast.y }
            : { x: secondLast.x, y: newPoint.y };
          result.splice(result.length - 1, 0, bendPoint);
        } else {
          result[result.length - 2] = (targetSide === 'top' || targetSide === 'bottom')
            ? { x: newPoint.x, y: secondLast.y }
            : { x: secondLast.x, y: newPoint.y };
        }
      }
    } else {
      const y = last.y;
      const inYRange = y >= targetRect.top && y <= targetRect.top + targetRect.height;
      if (inYRange) {
        let targetSide: Side;
        let targetT: number;
        if (endSide !== undefined && endT !== undefined) {
          targetSide = endSide;
          targetT = endT;
        } else {
          const currentSide: Side = last.x <= targetRect.left + 0.5 ? 'left' : 'right';
          const dockResult = dockSideFromNeighbor(targetRect, secondLast, currentSide);
          targetSide = dockResult.side;
          targetT = 0.5;
        }
        const newPoint = sideAndTToPoint(targetRect, targetSide, targetT);
        result[result.length - 1] = newPoint;
        if (originalLength === 2) {
          const bendPoint = (targetSide === 'top' || targetSide === 'bottom')
            ? { x: newPoint.x, y: secondLast.y }
            : { x: secondLast.x, y: newPoint.y };
          result.splice(result.length - 1, 0, bendPoint);
        } else {
          result[result.length - 2] = (targetSide === 'top' || targetSide === 'bottom')
            ? { x: newPoint.x, y: secondLast.y }
            : { x: secondLast.x, y: newPoint.y };
        }
      }
    }
  }

  result = result.filter((p, i) => {
    if (i === 0 || i === result.length - 1) return true; // Keep endpoints
    return !isInside(p, sourceRect) && !isInside(p, targetRect);
  });

  for (let i = 0; i < result.length - 1; i++) {
    const dx = Math.abs(result[i + 1].x - result[i].x);
    const dy = Math.abs(result[i + 1].y - result[i].y);

    if (dx > 0.01 && dy > 0.01) {
      const corner1: Point = { x: result[i + 1].x, y: result[i].y };
      const isCorner1Inside = isInside(corner1, sourceRect) || isInside(corner1, targetRect);

      if (!isCorner1Inside) {
        result.splice(i + 1, 0, corner1);
        continue;
      }

      const corner2: Point = { x: result[i].x, y: result[i + 1].y };
      const isCorner2Inside = isInside(corner2, sourceRect) || isInside(corner2, targetRect);

      if (!isCorner2Inside) {
        result.splice(i + 1, 0, corner2);
        continue;
      }
      if (startSide !== undefined && endSide !== undefined) {
        break;
      }
      return initialWaypoints(sourceRect, targetRect);
    }
  }

  let cleaned = cleanWaypoints(result);
  let prevLength = -1;
  let cleanIterations = 0;

  while (cleaned.length !== prevLength && cleanIterations < 3) {
    prevLength = cleaned.length;
    cleaned = cleanWaypoints(cleaned);
    cleanIterations++;
  }

  return cleaned;
}

/**
 * Extracts segments from waypoints with metadata.
 *
 * @param points - Waypoints
 * @returns Array of segments with index, endpoints, orientation, length
 */
export function segments(points: Point[]): Segment[] {
  if (points.length < 2) {
    return [];
  }

  const segs: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const length = Math.sqrt(dx * dx + dy * dy);
    const orientation = dx > dy ? 'horizontal' : 'vertical';

    segs.push({ index: i, a, b, orientation, length });
  }

  return segs;
}

/**
 * Returns center position of a segment (for bar handle).
 * Bar exists even on zero-length segment (orientation preserved).
 *
 * @param segment - Segment metadata
 * @returns Center point of segment
 */
export function segmentBarPosition(segment: Segment): Point {
  return {
    x: (segment.a.x + segment.b.x) / 2,
    y: (segment.a.y + segment.b.y) / 2
  };
}

/**
 * Converts waypoints to SVG path string with right angles.
 *
 * @param points - Waypoints
 * @returns SVG path string (e.g., "M 100 100 L 200 100 L 200 200")
 */
export function waypointsToPath(points: Point[]): string {
  if (points.length === 0) {
    return '';
  }

  const parts: string[] = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length; i++) {
    parts.push(`L ${points[i].x} ${points[i].y}`);
  }

  return parts.join(' ');
}

/**
 * Calculates angle of arrowhead based on last segment direction.
 * Returns angle in degrees:
 * - 0° = pointing right
 * - 90° = pointing down
 * - 180° = pointing left
 * - -90° = pointing up
 *
 * @param points - Waypoints
 * @returns Angle in degrees
 */
export function arrowheadAngle(points: Point[]): number {
  if (points.length < 2) {
    return 0;
  }

  const last = points[points.length - 1];
  const secondLast = points[points.length - 2];
  const dx = last.x - secondLast.x;
  const dy = last.y - secondLast.y;

  const angleRad = Math.atan2(dy, dx);
  const angleDeg = (angleRad * 180) / Math.PI;

  return angleDeg;
}

/**
 * Repairs waypoints after shape movement, preserving corners when possible.
 * Uses diagram-js ManhattanLayout.repairConnection.
 *
 * Endpoints are re-docked on new shape positions, intermediate corners are preserved
 * when feasible, result remains orthogonal.
 *
 * INVARIANT: Endpoints remain on shape perimeters after operation.
 *
 * @param oldWaypoints - Previous waypoints
 * @param newSourceRect - New source shape position
 * @param newTargetRect - New target shape position
 * @param startSide - Source exit side
 * @param startT - Position on source side [0, 1]
 * @param endSide - Target entry side
 * @param endT - Position on target side [0, 1]
 * @returns Repaired waypoints with endpoints normalized
 */
export function repairWaypoints(
  oldWaypoints: Point[],
  newSourceRect: Rect,
  newTargetRect: Rect,
  startSide: Side,
  startT: number,
  endSide: Side,
  endT: number
): Point[] {
  if (oldWaypoints.length < 2) {
    // Fallback to fresh routing
    return initialWaypoints(newSourceRect, newTargetRect, startSide, startT, endSide, endT);
  }

  // Convert our Rect format to diagram-js format
  const sourceBox = {
    x: newSourceRect.left,
    y: newSourceRect.top,
    width: newSourceRect.width,
    height: newSourceRect.height
  };

  const targetBox = {
    x: newTargetRect.left,
    y: newTargetRect.top,
    width: newTargetRect.width,
    height: newTargetRect.height
  };

  // Calculate new start and end points
  const newStart = dockPoint(newSourceRect, startSide, startT);
  const newEnd = dockPoint(newTargetRect, endSide, endT);

  // Use ManhattanLayout.repairConnection to preserve corners when possible
  const repairedWaypoints = ManhattanLayout.repairConnection(
    sourceBox,
    targetBox,
    newStart,
    newEnd,
    oldWaypoints
  );

  let withEndpoints = [...repairedWaypoints];
  if (withEndpoints.length >= 2) {
    withEndpoints[0] = newStart;
    withEndpoints[withEndpoints.length - 1] = newEnd;
  }

  let result = normalizeToPerimeter(withEndpoints, newSourceRect, newTargetRect, startSide, startT, endSide, endT);

  for (let i = 0; i < result.length - 1; i++) {
    const dx = Math.abs(result[i + 1].x - result[i].x);
    const dy = Math.abs(result[i + 1].y - result[i].y);

    if (dx > 0.01 && dy > 0.01) {
      const corner1: Point = { x: result[i + 1].x, y: result[i].y };
      const isCorner1Inside = (
        corner1.x > newSourceRect.left + 0.5 && corner1.x < newSourceRect.left + newSourceRect.width - 0.5 &&
        corner1.y > newSourceRect.top + 0.5 && corner1.y < newSourceRect.top + newSourceRect.height - 0.5
      ) || (
        corner1.x > newTargetRect.left + 0.5 && corner1.x < newTargetRect.left + newTargetRect.width - 0.5 &&
        corner1.y > newTargetRect.top + 0.5 && corner1.y < newTargetRect.top + newTargetRect.height - 0.5
      );

      if (!isCorner1Inside) {
        result.splice(i + 1, 0, corner1);
        continue;
      }

      const corner2: Point = { x: result[i].x, y: result[i + 1].y };
      const isCorner2Inside = (
        corner2.x > newSourceRect.left + 0.5 && corner2.x < newSourceRect.left + newSourceRect.width - 0.5 &&
        corner2.y > newSourceRect.top + 0.5 && corner2.y < newSourceRect.top + newSourceRect.height - 0.5
      ) || (
        corner2.x > newTargetRect.left + 0.5 && corner2.x < newTargetRect.left + newTargetRect.width - 0.5 &&
        corner2.y > newTargetRect.top + 0.5 && corner2.y < newTargetRect.top + newTargetRect.height - 0.5
      );

      if (!isCorner2Inside) {
        result.splice(i + 1, 0, corner2);
        continue;
      }
      break;
    }
  }

  return enforceValidRoute(result, newSourceRect, newTargetRect, startSide, startT, endSide, endT, true).points;
}

/**
 * Returns point on shape border at specified side and parameter t.
 *
 * @param rect - Shape rectangle
 * @param side - Which side
 * @param t - Parameter [0, 1] along side (0 = start corner, 1 = end corner)
 * @returns Point on border
 */

const CONTAINER_CLEARANCE_MARGIN = 16;

/**
 * @param rect
 * @param side
 * @param parentRects
 * @returns
 */
export function calculateClearanceY(
  rect: Rect,
  side: Side,
  parentRects: Rect[]
): number | null {
  if (side === 'left' || side === 'right') {
    return null;
  }

  if (parentRects.length === 0) {
    return null;
  }

  if (side === 'top') {
    let minTop = rect.top;
    for (const parent of parentRects) {
      minTop = Math.min(minTop, parent.top);
    }
    return minTop - CONTAINER_CLEARANCE_MARGIN;
  }

  if (side === 'bottom') {
    let maxBottom = rect.top + rect.height;
    for (const parent of parentRects) {
      maxBottom = Math.max(maxBottom, parent.top + parent.height);
    }
    return maxBottom + CONTAINER_CLEARANCE_MARGIN;
  }

  return null;
}

export function dockPoint(rect: Rect, side: Side, t: number): Point {
  // Clamp t to [0, 1]
  const clamped = Math.max(0, Math.min(1, t));

  switch (side) {
    case 'top':
      return {
        x: rect.left + rect.width * clamped,
        y: rect.top
      };
    case 'right':
      return {
        x: rect.left + rect.width,
        y: rect.top + rect.height * clamped
      };
    case 'bottom':
      return {
        x: rect.left + rect.width * clamped,
        y: rect.top + rect.height
      };
    case 'left':
      return {
        x: rect.left,
        y: rect.top + rect.height * clamped
      };
  }
}

/**
 * Finds nearest point on rectangle perimeter to given point.
 * Returns { side, t, x, y } where t is parameter [0, 1] along side.
 *
 * @param rect
 * @param point
 * @param clampRange
 * @returns { side, t, x, y }
 */
export function nearestPerimeterPoint(
  rect: Rect,
  point: Point,
  clampRange = false
): { side: Side; t: number; x: number; y: number } {
  const sides: Side[] = ['top', 'right', 'bottom', 'left'];
  let nearest: { side: Side; t: number; x: number; y: number; distance: number } | null = null;

  for (const side of sides) {
    // Find closest point on this side
    let closestT: number;
    let closestPoint: Point;

    switch (side) {
      case 'top':
        closestT = (point.x - rect.left) / rect.width;
        break;
      case 'right':
        closestT = (point.y - rect.top) / rect.height;
        break;
      case 'bottom':
        closestT = (point.x - rect.left) / rect.width;
        break;
      case 'left':
        closestT = (point.y - rect.top) / rect.height;
        break;
    }

    closestT = clampRange
      ? Math.max(0.1, Math.min(0.9, closestT))
      : Math.max(0, Math.min(1, closestT));

    closestPoint = dockPoint(rect, side, closestT);

    const dx = point.x - closestPoint.x;
    const dy = point.y - closestPoint.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (!nearest || distance < nearest.distance) {
      nearest = { side, t: closestT, x: closestPoint.x, y: closestPoint.y, distance };
    }
  }

  return { side: nearest!.side, t: nearest!.t, x: nearest!.x, y: nearest!.y };
}

/**
 * Finds nearest anchor (middle of side) within snap radius.
 * Returns { side, t: 0.5 } if within radius, null otherwise.
 * Alias: snapToSideMiddle
 *
 * @param rect - Shape rectangle
 * @param point - Pointer position
 * @param radius - Snap radius in pixels (default: 14)
 * @returns Anchor { side, t } or null
 */
export function nearestAnchorSnap(rect: Rect, point: Point, radius: number = 14): { side: Side; t: number } | null {
  const anchors: Array<{ side: Side; point: Point }> = [
    { side: 'top', point: { x: rect.left + rect.width / 2, y: rect.top } },
    { side: 'right', point: { x: rect.left + rect.width, y: rect.top + rect.height / 2 } },
    { side: 'bottom', point: { x: rect.left + rect.width / 2, y: rect.top + rect.height } },
    { side: 'left', point: { x: rect.left, y: rect.top + rect.height / 2 } }
  ];

  let nearest: { side: Side; distance: number } | null = null;

  for (const anchor of anchors) {
    const dx = point.x - anchor.point.x;
    const dy = point.y - anchor.point.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance <= radius) {
      if (!nearest || distance < nearest.distance) {
        nearest = { side: anchor.side, distance };
      }
    }
  }

  return nearest ? { side: nearest.side, t: 0.5 } : null;
}

/**
 * Alias for nearestAnchorSnap - finds nearest side middle within snap radius.
 * Preferred name for P2+ perimeter dragging feature.
 */
export const snapToSideMiddle = nearestAnchorSnap;

/**
 * Moves a segment perpendicular to its direction.
 * Interior segment: modifies coordinates of both endpoints.
 * Segment adjacent to anchored endpoint: inserts points to create bridge.
 *
 * INVARIANT: Endpoints remain on shape perimeters after operation.
 *
 * @param points - Current waypoints
 * @param segmentIndex - Index of segment to move (0-based)
 * @param delta - Distance to move (perpendicular to segment direction)
 * @param sourceRect - Source shape rectangle (for endpoint normalization)
 * @param targetRect - Target shape rectangle (for endpoint normalization)
 * @returns New waypoints with segment moved and endpoints normalized
 */
/**
 * Route contract shared by all drag operations (I1-I5):
 * I1 endpoints on their shape perimeter, I3 no waypoint inside a shape,
 * I4 orthogonal segments, I5 no duplicate or collinear consecutive points.
 */
function isValidRoute(points: Point[], sourceRect: Rect, targetRect: Rect): boolean {
  if (points.length < 2) return false;
  const onPerimeter = (p: Point, r: Rect): boolean => {
    const tol = 1;
    const onV = Math.abs(p.x - r.left) < tol || Math.abs(p.x - (r.left + r.width)) < tol;
    const onH = Math.abs(p.y - r.top) < tol || Math.abs(p.y - (r.top + r.height)) < tol;
    const inX = p.x >= r.left - tol && p.x <= r.left + r.width + tol;
    const inY = p.y >= r.top - tol && p.y <= r.top + r.height + tol;
    return (onV && inY) || (onH && inX);
  };
  const inside = (p: Point, r: Rect): boolean =>
    p.x > r.left + 0.5 && p.x < r.left + r.width - 0.5 && p.y > r.top + 0.5 && p.y < r.top + r.height - 0.5;
  if (!onPerimeter(points[0], sourceRect) || !onPerimeter(points[points.length - 1], targetRect)) return false;
  for (let i = 1; i < points.length - 1; i++) {
    if (inside(points[i], sourceRect) || inside(points[i], targetRect)) return false;
  }
  for (let i = 0; i < points.length - 1; i++) {
    const dx = Math.abs(points[i + 1].x - points[i].x);
    const dy = Math.abs(points[i + 1].y - points[i].y);
    if (dx >= 0.01 && dy >= 0.01) return false;
    if (dx < 0.01 && dy < 0.01) return false;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    if (Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 0.01) return false;
  }
  return true;
}

function redockEndpoints(points: Point[], sourceRect: Rect, targetRect: Rect,
                         startSide: Side, startT: number, endSide: Side, endT: number): Point[] {
  const result = [...points];
  const leg = (dock: Point, side: Side, next: Point): Point | null => {
    if (Math.abs(dock.x - next.x) < 0.01 || Math.abs(dock.y - next.y) < 0.01) return null;
    return (side === 'top' || side === 'bottom') ? { x: dock.x, y: next.y } : { x: next.x, y: dock.y };
  };
  const start = sideAndTToPoint(sourceRect, startSide, startT);
  if (Math.abs(start.x - result[0].x) > 0.5 || Math.abs(start.y - result[0].y) > 0.5) {
    result[0] = start;
    const corner = leg(start, startSide, result[1]);
    if (corner) result.splice(1, 0, corner);
  }
  const end = sideAndTToPoint(targetRect, endSide, endT);
  const last = result.length - 1;
  if (Math.abs(end.x - result[last].x) > 0.5 || Math.abs(end.y - result[last].y) > 0.5) {
    result[last] = end;
    const corner = leg(end, endSide, result[last - 1]);
    if (corner) result.splice(last, 0, corner);
  }
  return cleanWaypoints(result);
}

function enforceValidRoute(points: Point[], sourceRect: Rect, targetRect: Rect,
                           startSide: Side, startT: number, endSide: Side, endT: number,
                           tryRedock: boolean): { points: Point[]; startSide: Side; startT: number; endSide: Side; endT: number } {
  if (isValidRoute(points, sourceRect, targetRect)) {
    return { points, startSide, startT, endSide, endT };
  }
  if (tryRedock && points.length >= 2) {
    const redocked = redockEndpoints(points, sourceRect, targetRect, startSide, startT, endSide, endT);
    if (isValidRoute(redocked, sourceRect, targetRect)) {
      return { points: redocked, startSide, startT, endSide, endT };
    }
  }
  const reset = initialWaypoints(sourceRect, targetRect, startSide, startT, endSide, endT);
  if (isValidRoute(reset, sourceRect, targetRect)) {
    return { points: reset, startSide, startT, endSide, endT };
  }
  const plain = initialWaypoints(sourceRect, targetRect);
  const sides = extractDockSides(plain, sourceRect, targetRect);
  return { points: plain, startSide: sides.startSide, startT: sides.startT, endSide: sides.endSide, endT: sides.endT };
}

export function moveSegment(
  points: Point[],
  segmentIndex: number,
  delta: number,
  sourceRect: Rect,
  targetRect: Rect,
  startSide?: Side,
  startT?: number,
  endSide?: Side,
  endT?: number
): { points: Point[]; startSide: Side; startT: number; endSide: Side; endT: number } {
  if (points.length < 2 || segmentIndex < 0 || segmentIndex >= points.length - 1) {
    return {
      points,
      startSide: startSide ?? 'right',
      startT: startT ?? 0.5,
      endSide: endSide ?? 'left',
      endT: endT ?? 0.5
    };
  }

  const segs = segments(points);
  if (segmentIndex >= segs.length) {
    return {
      points,
      startSide: startSide ?? 'right',
      startT: startT ?? 0.5,
      endSide: endSide ?? 'left',
      endT: endT ?? 0.5
    };
  }

  const seg = segs[segmentIndex];
  let newPoints = [...points];

  // Current sides/t with defaults
  let currentStartSide = startSide ?? 'right';
  let currentStartT = startT ?? 0.5;
  let currentEndSide = endSide ?? 'left';
  let currentEndT = endT ?? 0.5;

  const affectsStart = segmentIndex === 0;
  const affectsEnd = segmentIndex === points.length - 2;

  if (points.length === 2 && (affectsStart || affectsEnd)) {
    if (seg.orientation === 'horizontal') {
      const newY = seg.a.y + delta;
      newPoints.splice(1, 0,
        { x: seg.a.x, y: newY },
        { x: seg.b.x, y: newY }
      );
    } else {
      const newX = seg.a.x + delta;
      newPoints.splice(1, 0,
        { x: newX, y: seg.a.y },
        { x: newX, y: seg.b.y }
      );
    }
  }

  if (seg.orientation === 'horizontal') {
    const newY = seg.a.y + delta;

    if (!affectsStart && !affectsEnd) {
      const prevPoint = newPoints[segmentIndex];
      const nextPoint = newPoints[segmentIndex + 1];

      const needsPrevBend = Math.abs(prevPoint.y - newY) > 0.01;
      const needsNextBend = Math.abs(nextPoint.y - newY) > 0.01;

      if (needsPrevBend && needsNextBend) {
        newPoints.splice(segmentIndex + 1, 0,
          { x: seg.a.x, y: newY },
          { x: seg.b.x, y: newY }
        );
        newPoints[segmentIndex] = { x: seg.a.x, y: prevPoint.y };
        newPoints[segmentIndex + 3] = { x: seg.b.x, y: nextPoint.y };
      } else {
        newPoints[segmentIndex] = { x: seg.a.x, y: newY };
        newPoints[segmentIndex + 1] = { x: seg.b.x, y: newY };
      }
    }

    if (affectsStart) {
      const direction = 'horizontal';
      const barCoord = newY;

      const neighbor = newPoints[1];
      const centerY = sourceRect.top + sourceRect.height / 2;
      const defaultStartSide: Side = neighbor.y < centerY ? 'top' : 'bottom';

      const sideResult = dockSideFromBar(sourceRect, barCoord, direction, defaultStartSide, currentStartSide);
      const newStartSide = sideResult.side;

      let newStartT = currentStartT;
      if (newStartSide !== currentStartSide) {
        newStartT = recenterOnSideChange(currentStartSide, newStartSide, currentStartT);
      }

      currentStartSide = newStartSide;
      currentStartT = newStartT;

      if (points.length > 2) {
        newPoints[segmentIndex] = { x: seg.a.x, y: newY };
        newPoints[segmentIndex + 1] = { x: seg.b.x, y: newY };
      }
    }

    if (affectsEnd) {
      const direction = 'horizontal';
      const barCoord = newY;

      const neighbor = newPoints[newPoints.length - 2];
      const centerY = targetRect.top + targetRect.height / 2;
      const defaultEndSide: Side = neighbor.y < centerY ? 'top' : 'bottom';

      const sideResult = dockSideFromBar(targetRect, barCoord, direction, defaultEndSide, currentEndSide);
      const newEndSide = sideResult.side;

      let newEndT = currentEndT;
      if (newEndSide !== currentEndSide) {
        newEndT = recenterOnSideChange(currentEndSide, newEndSide, currentEndT);
      }

      currentEndSide = newEndSide;
      currentEndT = newEndT;

      // Apply delta to segment waypoints (BUGFIX: was missing)
      if (points.length > 2) {
        newPoints[segmentIndex] = { x: seg.a.x, y: newY };
        newPoints[segmentIndex + 1] = { x: seg.b.x, y: newY };
      }
    }
  } else {
    const newX = seg.a.x + delta;

    if (!affectsStart && !affectsEnd) {
      const prevPoint = newPoints[segmentIndex];
      const nextPoint = newPoints[segmentIndex + 1];

      const needsPrevBend = Math.abs(prevPoint.x - newX) > 0.01;
      const needsNextBend = Math.abs(nextPoint.x - newX) > 0.01;

      if (needsPrevBend && needsNextBend) {
        newPoints.splice(segmentIndex + 1, 0,
          { x: newX, y: seg.a.y },
          { x: newX, y: seg.b.y }
        );
        newPoints[segmentIndex] = { x: prevPoint.x, y: seg.a.y };
        newPoints[segmentIndex + 3] = { x: nextPoint.x, y: seg.b.y };
      } else {
        newPoints[segmentIndex] = { x: newX, y: seg.a.y };
        newPoints[segmentIndex + 1] = { x: newX, y: seg.b.y };
      }
    }

    if (affectsStart) {
      const direction = 'vertical';
      const barCoord = newX;

      const neighbor = newPoints[1];
      const centerY = sourceRect.top + sourceRect.height / 2;
      const defaultStartSide: Side = neighbor.y < centerY ? 'top' : 'bottom';

      const sideResult = dockSideFromBar(sourceRect, barCoord, direction, defaultStartSide, currentStartSide);
      const newStartSide = sideResult.side;

      let newStartT = currentStartT;
      if (newStartSide !== currentStartSide) {
        newStartT = recenterOnSideChange(currentStartSide, newStartSide, currentStartT);
      }

      currentStartSide = newStartSide;
      currentStartT = newStartT;

      if (points.length > 2) {
        newPoints[segmentIndex] = { x: newX, y: seg.a.y };
        newPoints[segmentIndex + 1] = { x: newX, y: seg.b.y };
      }
    }

    if (affectsEnd) {
      const direction = 'vertical';
      const barCoord = newX;

      const neighbor = newPoints[newPoints.length - 2];
      const centerY = targetRect.top + targetRect.height / 2;
      const defaultEndSide: Side = neighbor.y < centerY ? 'top' : 'bottom';

      const sideResult = dockSideFromBar(targetRect, barCoord, direction, defaultEndSide, currentEndSide);
      const newEndSide = sideResult.side;

      let newEndT = currentEndT;
      if (newEndSide !== currentEndSide) {
        newEndT = recenterOnSideChange(currentEndSide, newEndSide, currentEndT);
      }

      currentEndSide = newEndSide;
      currentEndT = newEndT;

      if (points.length > 2) {
        newPoints[segmentIndex] = { x: newX, y: seg.a.y };
        newPoints[segmentIndex + 1] = { x: newX, y: seg.b.y };
      }
    }
  }

  const sidesChanged = (currentStartSide !== startSide) || (currentEndSide !== endSide);

  let finalPoints: Point[];
  if (sidesChanged && newPoints.length === 2) {
    finalPoints = initialWaypoints(sourceRect, targetRect, currentStartSide, currentStartT, currentEndSide, currentEndT);
  } else if (sidesChanged && newPoints.length > 2) {
    finalPoints = cleanWaypoints(newPoints);
  } else {
    finalPoints = normalizeToPerimeter(cleanWaypoints(newPoints), sourceRect, targetRect,
                                       currentStartSide, currentStartT, currentEndSide, currentEndT);
  }

  return enforceValidRoute(finalPoints, sourceRect, targetRect, currentStartSide, currentStartT, currentEndSide, currentEndT, true);
}

/**
 * Moves a waypoint (corner) to a new position.
 * Adjusts neighbors to maintain orthogonality:
 * - Horizontal neighbor takes new Y
 * - Vertical neighbor takes new X
 * If neighbor is an anchored endpoint, inserts new corner instead of moving it.
 *
 * INVARIANT: Endpoints remain on shape perimeters after operation.
 *
 * @param points - Current waypoints
 * @param index - Index of waypoint to move (not endpoint)
 * @param newPoint - New position
 * @param sourceRect - Source shape rectangle (for endpoint normalization)
 * @param targetRect - Target shape rectangle (for endpoint normalization)
 * @returns New waypoints with corner moved and endpoints normalized
 */
export function moveWaypoint(
  points: Point[],
  index: number,
  newPoint: Point,
  sourceRect: Rect,
  targetRect: Rect,
  startSide: Side,
  startT: number,
  endSide: Side,
  endT: number
): { points: Point[]; startSide: Side; startT: number; endSide: Side; endT: number } {
  if (points.length < 3 || index <= 0 || index >= points.length - 1) {
    return { points, startSide, startT, endSide, endT };
  }

  const currentPoint = points[index];
  const dx = newPoint.x - currentPoint.x;
  const dy = newPoint.y - currentPoint.y;


  let result = { points: [...points], startSide, startT, endSide, endT };

  const segBefore = points[index - 1];
  const dxBefore = Math.abs(currentPoint.x - segBefore.x);
  const dyBefore = Math.abs(currentPoint.y - segBefore.y);
  const isHorizontalBefore = dxBefore > dyBefore;

  if (isHorizontalBefore) {
    if (Math.abs(dy) > 0.01) {
      result = moveSegment(result.points, index - 1, dy, sourceRect, targetRect, result.startSide, result.startT, result.endSide, result.endT);
    }
  } else {
    if (Math.abs(dx) > 0.01) {
      result = moveSegment(result.points, index - 1, dx, sourceRect, targetRect, result.startSide, result.startT, result.endSide, result.endT);
    }
  }

  let newIndex = -1;
  let minDist = Number.MAX_VALUE;
  for (let i = 1; i < result.points.length - 1; i++) {
    const p = result.points[i];
    const dist = Math.abs(p.x - (currentPoint.x + (isHorizontalBefore ? 0 : dx))) +
                 Math.abs(p.y - (currentPoint.y + (isHorizontalBefore ? dy : 0)));
    if (dist < minDist) {
      minDist = dist;
      newIndex = i;
    }
  }
  if (newIndex < 0) newIndex = Math.min(index, result.points.length - 2);

  if (newIndex + 1 < result.points.length) {
    const segAfter = result.points[newIndex + 1];
    const currentAfter = result.points[newIndex];
    const dxAfter = Math.abs(segAfter.x - currentAfter.x);
    const dyAfter = Math.abs(segAfter.y - currentAfter.y);
    const isHorizontalAfter = dxAfter > dyAfter;

    if (isHorizontalAfter) {
      if (Math.abs(dy) > 0.01) {
        result = moveSegment(result.points, newIndex, dy, sourceRect, targetRect, result.startSide, result.startT, result.endSide, result.endT);
      }
    } else {
      if (Math.abs(dx) > 0.01) {
        result = moveSegment(result.points, newIndex, dx, sourceRect, targetRect, result.startSide, result.startT, result.endSide, result.endT);
      }
    }
  }

  return result;
}

/**
 * Moves endpoint along shape perimeter with optional anchor snapping.
 * Returns new docking { side, t } and updated waypoints.
 * Preserves intermediate corners when possible (uses repairWaypoints).
 *
 * INVARIANT: Endpoints remain on shape perimeters after operation.
 *
 * @param points - Current waypoints
 * @param whichEnd - Which endpoint to move ('start' or 'end')
 * @param sourceRect - Source shape rectangle
 * @param targetRect - Target shape rectangle
 * @param pointerPoint - Pointer position
 * @returns { side, t, points } - New docking parameters and normalized waypoints
 */
export function moveDock(
  points: Point[],
  whichEnd: 'start' | 'end',
  sourceRect: Rect,
  targetRect: Rect,
  pointerPoint: Point,
  startSide: Side,
  startT: number,
  endSide: Side,
  endT: number
): { startSide: Side; startT: number; endSide: Side; endT: number; points: Point[] } {
  // Determine which rect we're working with
  const movingRect = whichEnd === 'start' ? sourceRect : targetRect;
  const otherRect = whichEnd === 'start' ? targetRect : sourceRect;

  // First, try to snap to nearest anchor
  const anchorSnap = nearestAnchorSnap(movingRect, pointerPoint, 14);

  if (anchorSnap) {
    // Snapped to anchor
    const newDockPoint = dockPoint(movingRect, anchorSnap.side, anchorSnap.t);

    // Use repairWaypoints to update path, preserving the other endpoint's side/t
    let newPoints: Point[];
    let newStartSide: Side;
    let newStartT: number;
    let newEndSide: Side;
    let newEndT: number;

    if (whichEnd === 'start') {
      // Moving start endpoint, preserve end
      newStartSide = anchorSnap.side;
      newStartT = anchorSnap.t;
      newEndSide = endSide;
      newEndT = endT;
      newPoints = repairWaypoints(points, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT);
    } else {
      // Moving end endpoint, preserve start
      newStartSide = startSide;
      newStartT = startT;
      newEndSide = anchorSnap.side;
      newEndT = anchorSnap.t;
      newPoints = repairWaypoints(points, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT);
    }

    const finalPoints = normalizeToPerimeter(newPoints, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT);

    return enforceValidRoute(finalPoints, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT, true);
  }

  const nearest = nearestPerimeterPoint(movingRect, pointerPoint, true);
  const newDockPoint = { x: nearest.x, y: nearest.y };

  let newPoints: Point[];
  let newStartSide: Side;
  let newStartT: number;
  let newEndSide: Side;
  let newEndT: number;

  if (whichEnd === 'start') {
    newStartSide = nearest.side;
    newStartT = nearest.t;
    newEndSide = endSide;
    newEndT = endT;
    newPoints = repairWaypoints(points, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT);
  } else {
    newStartSide = startSide;
    newStartT = startT;
    newEndSide = nearest.side;
    newEndT = nearest.t;
    newPoints = repairWaypoints(points, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT);
  }

  const finalPoints = normalizeToPerimeter(newPoints, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT);

  return enforceValidRoute(finalPoints, sourceRect, targetRect, newStartSide, newStartT, newEndSide, newEndT, true);
}

/**
 * Finds nearest perimeter point on rect to given point.
 * Returns { side, t } with t clamped to [0.1, 0.9].
 */
/**
 * Finds which side of rect a point is nearest to.
 */
function findNearestSide(rect: Rect, point: Point): Side {
  const distances = {
    top: Math.abs(point.y - rect.top),
    right: Math.abs(point.x - (rect.left + rect.width)),
    bottom: Math.abs(point.y - (rect.top + rect.height)),
    left: Math.abs(point.x - rect.left)
  };

  let minSide: Side = 'top';
  let minDist = distances.top;

  for (const side of ['right', 'bottom', 'left'] as Side[]) {
    if (distances[side] < minDist) {
      minDist = distances[side];
      minSide = side;
    }
  }

  return minSide;
}

/**
 * Extracts dock sides and parameters from normalized waypoints.
 * Analyzes the position of the first and last waypoints to determine
 * which side they're on and their parameter t along that side.
 *
 * @param points - Normalized waypoints (endpoints must be on perimeters)
 * @param sourceRect - Source shape rectangle
 * @param targetRect - Target shape rectangle
 * @returns { startSide, startT, endSide, endT }
 */
export function extractDockSides(
  points: Point[],
  sourceRect: Rect,
  targetRect: Rect
): { startSide: Side; startT: number; endSide: Side; endT: number } {
  if (points.length < 2) {
    return { startSide: 'right', startT: 0.5, endSide: 'left', endT: 0.5 };
  }

  const first = points[0];
  const last = points[points.length - 1];

  // Determine start side
  const TOLERANCE = 1;
  let startSide: Side = 'right';
  let startT = 0.5;

  if (Math.abs(first.y - sourceRect.top) < TOLERANCE) {
    startSide = 'top';
    startT = (first.x - sourceRect.left) / sourceRect.width;
  } else if (Math.abs(first.y - (sourceRect.top + sourceRect.height)) < TOLERANCE) {
    startSide = 'bottom';
    startT = (first.x - sourceRect.left) / sourceRect.width;
  } else if (Math.abs(first.x - sourceRect.left) < TOLERANCE) {
    startSide = 'left';
    startT = (first.y - sourceRect.top) / sourceRect.height;
  } else if (Math.abs(first.x - (sourceRect.left + sourceRect.width)) < TOLERANCE) {
    startSide = 'right';
    startT = (first.y - sourceRect.top) / sourceRect.height;
  }

  // Clamp startT
  startT = Math.max(0, Math.min(1, startT));

  // Determine end side
  let endSide: Side = 'left';
  let endT = 0.5;

  if (Math.abs(last.y - targetRect.top) < TOLERANCE) {
    endSide = 'top';
    endT = (last.x - targetRect.left) / targetRect.width;
  } else if (Math.abs(last.y - (targetRect.top + targetRect.height)) < TOLERANCE) {
    endSide = 'bottom';
    endT = (last.x - targetRect.left) / targetRect.width;
  } else if (Math.abs(last.x - targetRect.left) < TOLERANCE) {
    endSide = 'left';
    endT = (last.y - targetRect.top) / targetRect.height;
  } else if (Math.abs(last.x - (targetRect.left + targetRect.width)) < TOLERANCE) {
    endSide = 'right';
    endT = (last.y - targetRect.top) / targetRect.height;
  }

  // Clamp endT
  endT = Math.max(0, Math.min(1, endT));

  return { startSide, startT, endSide, endT };
}

/**
 * Determines the dock side based on the position of a bar (horizontal or vertical segment)
 * relative to a shape rectangle. Used for automatic side switching when dragging the middle bar.
 *
 * RULES (with MARGIN = 12px):
 * - For horizontal bar (direction='horizontal'):
 *   - barCoord (y) < rect.top - MARGIN        → 'top'
 *   - barCoord (y) > rect.bottom + MARGIN     → 'bottom'
 *   - Otherwise (bar in vertical band)        → previousSide (default)
 * - For vertical bar (direction='vertical'):
 *   - barCoord (x) < rect.left - MARGIN       → 'left'
 *   - barCoord (x) > rect.right + MARGIN      → 'right'
 *   - Otherwise (bar in horizontal band)      → previousSide (default)
 *
 * Hysteresis: When bar crosses a threshold, it must move hysteresisMargin pixels
 * beyond the threshold before the side changes. This prevents flickering when the
 * bar oscillates around the threshold.
 *
 * @param rect - Shape rectangle
 * @param barCoord - The coordinate of the bar (y for horizontal, x for vertical)
 * @param direction - 'horizontal' or 'vertical'
 * @param previousSide - Previous dock side (default for in-band, and for hysteresis)
 * @param hysteresisMargin - Additional margin for hysteresis (default: 4px)
 * @returns { side } - The determined dock side
 */
export function dockSideFromBar(
  rect: Rect,
  barCoord: number,
  direction: 'horizontal' | 'vertical',
  defaultSide: Side,
  previousSide?: Side,
  hysteresisMargin: number = 4
): { side: Side } {
  const MARGIN = 12;
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  const currentSide = previousSide ?? defaultSide;

  if (direction === 'horizontal') {
    // Horizontal bar: check y coordinate
    const topThreshold = rect.top - MARGIN;
    const bottomThreshold = bottom + MARGIN;

    // Entry thresholds (without hysteresis)
    if (barCoord < topThreshold) {
      return { side: 'top' };
    }
    if (barCoord > bottomThreshold) {
      return { side: 'bottom' };
    }

    // Hysteresis zones: stay on edge side if within hysteresis margin
    if (currentSide === 'top' && barCoord < topThreshold + hysteresisMargin) {
      return { side: 'top' };
    }
    if (currentSide === 'bottom' && barCoord > bottomThreshold - hysteresisMargin) {
      return { side: 'bottom' };
    }

    // In middle band: preserve currentSide (including top/bottom during drag), else use defaultSide
    if (currentSide === 'top' || currentSide === 'bottom' || currentSide === 'left' || currentSide === 'right') {
      return { side: currentSide };
    }
    return { side: defaultSide };
  } else {
    // Vertical bar: check x coordinate
    const leftThreshold = rect.left - MARGIN;
    const rightThreshold = right + MARGIN;

    // Entry thresholds (without hysteresis)
    if (barCoord < leftThreshold) {
      return { side: 'left' };
    }
    if (barCoord > rightThreshold) {
      return { side: 'right' };
    }

    // Hysteresis zones: stay on edge side if within hysteresis margin
    if (currentSide === 'left' && barCoord < leftThreshold + hysteresisMargin) {
      return { side: 'left' };
    }
    if (currentSide === 'right' && barCoord > rightThreshold - hysteresisMargin) {
      return { side: 'right' };
    }

    // In middle band: preserve currentSide (including left/right during drag), else use defaultSide
    if (currentSide === 'left' || currentSide === 'right' || currentSide === 'top' || currentSide === 'bottom') {
      return { side: currentSide };
    }
    return { side: defaultSide };
  }
}

/**
 * Determines the new t (parameter along side) when the dock side changes.
 *
 * RULE:
 * - If prevSide === newSide: return prevT (preserve custom position)
 * - If prevSide !== newSide: return 0.5 (recenter to middle of new side)
 *
 * This ensures that:
 * - User's manual adjustments are preserved when the side doesn't change
 * - Endpoints are centered when the side changes automatically
 *
 * @param prevSide - Previous dock side
 * @param newSide - New dock side
 * @param prevT - Previous t parameter [0, 1]
 * @returns New t parameter [0, 1]
 */
export function recenterOnSideChange(
  prevSide: Side,
  newSide: Side,
  prevT: number
): number {
  if (prevSide === newSide) {
    return prevT; // Side didn't change: preserve t
  }
  return 0.5; // Side changed: recenter to middle
}

/**
 * Determines the dock side based on the position of the neighbor point relative to the rect.
 * Pushes neighbor away from rect if it's too close (< 12px).
 * Uses hysteresis: when distances are equal, preserves previousSide.
 *
 * RULES:
 * - neighbor.y < rect.top - 12    → 'top'
 * - neighbor.y > rect.bottom + 12 → 'bottom'
 * - neighbor.x < rect.left - 12   → 'left'
 * - neighbor.x > rect.right + 12  → 'right'
 * - If neighbor is within 12px margin or inside: push it out by 12px on the nearest side
 *   (use previousSide for hysteresis when distances are equal)
 *
 * @param rect - Shape rectangle
 * @param neighbor - The neighboring waypoint (first corner for start, last corner for end)
 * @param previousSide - Previous dock side (for hysteresis)
 * @returns { side, neighborAdjusted } - The dock side and potentially adjusted neighbor position
 */
export function dockSideFromNeighbor(
  rect: Rect,
  neighbor: Point,
  previousSide: Side = 'right'
): { side: Side; neighborAdjusted: Point } {
  const MARGIN = 12;
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;

  // Calculate distances to each side
  const distToTop = neighbor.y - (rect.top - MARGIN);
  const distToBottom = (bottom + MARGIN) - neighbor.y;
  const distToLeft = neighbor.x - (rect.left - MARGIN);
  const distToRight = (right + MARGIN) - neighbor.x;

  // Determine if neighbor is outside the margin zone on each side
  const aboveMargin = neighbor.y < rect.top - MARGIN;
  const belowMargin = neighbor.y > bottom + MARGIN;
  const leftOfMargin = neighbor.x < rect.left - MARGIN;
  const rightOfMargin = neighbor.x > right + MARGIN;

  // Case 1: Neighbor is clearly outside margin zone
  if (aboveMargin) {
    return { side: 'top', neighborAdjusted: neighbor };
  }
  if (belowMargin) {
    return { side: 'bottom', neighborAdjusted: neighbor };
  }
  if (leftOfMargin) {
    return { side: 'left', neighborAdjusted: neighbor };
  }
  if (rightOfMargin) {
    return { side: 'right', neighborAdjusted: neighbor };
  }

  // Case 2: Neighbor is inside margin zone or inside rect - need to push it out
  // Find the nearest side to push neighbor to
  const distances = [
    { side: 'top' as Side, distance: Math.abs(neighbor.y - rect.top) },
    { side: 'bottom' as Side, distance: Math.abs(neighbor.y - bottom) },
    { side: 'left' as Side, distance: Math.abs(neighbor.x - rect.left) },
    { side: 'right' as Side, distance: Math.abs(neighbor.x - right) }
  ];

  // Sort by distance
  distances.sort((a, b) => a.distance - b.distance);

  // Use hysteresis: if distances are equal within tolerance, prefer previousSide
  const minDist = distances[0].distance;
  const TOLERANCE = 0.5;
  const equalSides = distances.filter(d => Math.abs(d.distance - minDist) < TOLERANCE);

  let chosenSide: Side;
  if (equalSides.length > 1 && equalSides.some(d => d.side === previousSide)) {
    chosenSide = previousSide;
  } else {
    chosenSide = distances[0].side;
  }

  // Push neighbor out by MARGIN from the chosen side
  let adjustedNeighbor: Point;
  switch (chosenSide) {
    case 'top':
      adjustedNeighbor = { x: neighbor.x, y: rect.top - MARGIN };
      break;
    case 'bottom':
      adjustedNeighbor = { x: neighbor.x, y: bottom + MARGIN };
      break;
    case 'left':
      adjustedNeighbor = { x: rect.left - MARGIN, y: neighbor.y };
      break;
    case 'right':
      adjustedNeighbor = { x: right + MARGIN, y: neighbor.y };
      break;
  }

  return { side: chosenSide, neighborAdjusted: adjustedNeighbor };
}

/**
 * Chooses bar position when dragging a segment between two shapes.
 * If the bar would be inside either shape, pushes it outside both shapes
 * on the side closest to the pointer.
 *
 * Returns a position OUTSIDE the margin zones (≤ top-24 or ≥ bottom+24)
 * so that dockSideFromBar will return top/bottom (not in-band).
 *
 * @param sourceRect - Source shape rectangle
 * @param targetRect - Target shape rectangle
 * @param barCoord - The coordinate of the bar (y for horizontal bar, x for vertical bar)
 * @param orientation - 'horizontal' or 'vertical'
 * @returns Adjusted bar coordinate outside both shapes and their margin zones
 */
export function chooseBarPosition(
  sourceRect: Rect,
  targetRect: Rect,
  barCoord: number,
  orientation: 'horizontal' | 'vertical'
): number {
  const MARGIN = 12;
  const OUTER_MARGIN = 24; // 2 * MARGIN to be clearly outside both shapes

  if (orientation === 'horizontal') {
    // Bar is horizontal: check if barCoord (y) intersects either shape
    const sourceBottom = sourceRect.top + sourceRect.height;
    const targetBottom = targetRect.top + targetRect.height;

    const sourceRange = { min: sourceRect.top, max: sourceBottom };
    const targetRange = { min: targetRect.top, max: targetBottom };

    // Find the overall range covered by both shapes
    const minTop = Math.min(sourceRange.min, targetRange.min);
    const maxBottom = Math.max(sourceRange.max, targetRange.max);

    // If bar is outside both shapes, return as-is
    if (barCoord < minTop || barCoord > maxBottom) {
      return barCoord;
    }

    const distAbove = Math.abs(barCoord - minTop);
    const distBelow = Math.abs(barCoord - maxBottom);

    if (distAbove <= distBelow) {
      return minTop - OUTER_MARGIN;
    } else {
      return maxBottom + OUTER_MARGIN;
    }
  } else {
    const sourceRight = sourceRect.left + sourceRect.width;
    const targetRight = targetRect.left + targetRect.width;

    const sourceRange = { min: sourceRect.left, max: sourceRight };
    const targetRange = { min: targetRect.left, max: targetRight };

    const minLeft = Math.min(sourceRange.min, targetRange.min);
    const maxRight = Math.max(sourceRange.max, targetRange.max);

    if (barCoord < minLeft || barCoord > maxRight) {
      return barCoord;
    }

    const distLeft = Math.abs(barCoord - minLeft);
    const distRight = Math.abs(barCoord - maxRight);

    if (distLeft <= distRight) {
      return minLeft - OUTER_MARGIN;
    } else {
      return maxRight + OUTER_MARGIN;
    }
  }
}

/**
 * Calculates position for start marker (small circle at arrow start).
 *
 * @param points
 * @returns
 */
export function startMarkerPosition(points: Point[]): Point {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  return { x: points[0].x, y: points[0].y };
}

/**
 * Calculates position and angle for end arrowhead.
 * Angle is determined by the direction of the last segment.
 *
 * @param points
 * @returns
 */
export function endArrowhead(points: Point[]): { x: number; y: number; angleDeg: number } {
  if (points.length === 0) {
    return { x: 0, y: 0, angleDeg: 0 };
  }

  const lastPoint = points[points.length - 1];

  if (points.length === 1) {
    return { x: lastPoint.x, y: lastPoint.y, angleDeg: 0 };
  }

  const secondLastPoint = points[points.length - 2];
  const dx = lastPoint.x - secondLastPoint.x;
  const dy = lastPoint.y - secondLastPoint.y;

  const angleRad = Math.atan2(dy, dx);
  const angleDeg = angleRad * 180 / Math.PI;

  return {
    x: lastPoint.x,
    y: lastPoint.y,
    angleDeg
  };
}

const STUB_LENGTH = 24;
const ANCHOR_MARGIN = 8;
const SNAP_THRESHOLD = 6;
const MIN_Z_RUN = 24;

export type RouteKind = 'z-route' | 'straight-line' | 'complex';

export interface SimpleRouteInfo {
  kind: RouteKind;
  middleRunAxis: 'horizontal' | 'vertical';
  anchorAxis: 'horizontal' | 'vertical';
}

/**
 * @param points Current waypoints
 * @param startSide Source exit side
 * @param endSide Target entry side
 * @returns SimpleRouteInfo with correct middle run orientation, or null if complex
 */
export function detectSimpleRoute(
  points: Point[],
  startSide: Side,
  endSide: Side
): SimpleRouteInfo | null {
  if (points.length < 2) return null;

  const p0 = points[0];
  const p1 = points[points.length - 1];

  const startHorizontal = startSide === 'left' || startSide === 'right';
  const endHorizontal = endSide === 'left' || endSide === 'right';
  const startVertical = startSide === 'top' || startSide === 'bottom';
  const endVertical = endSide === 'top' || endSide === 'bottom';

  if (startHorizontal && endHorizontal) {
    const yDiff = Math.abs(p0.y - p1.y);
    const xSpacing = p1.x - p0.x;

    if (yDiff >= MIN_Z_RUN && xSpacing > 16) {
      return { kind: 'z-route', middleRunAxis: 'vertical', anchorAxis: 'horizontal' };
    } else if (yDiff < MIN_Z_RUN) {
      return { kind: 'straight-line', middleRunAxis: 'horizontal', anchorAxis: 'horizontal' };
    }
    return null;
  }

  if (startVertical && endVertical) {
    const xDiff = Math.abs(p0.x - p1.x);
    const yDiff = Math.abs(p0.y - p1.y);

    if (xDiff >= MIN_Z_RUN) {
      if (yDiff > 16) {
        return { kind: 'z-route', middleRunAxis: 'horizontal', anchorAxis: 'vertical' };
      } else {
        return { kind: 'straight-line', middleRunAxis: 'horizontal', anchorAxis: 'vertical' };
      }
    } else {
      return { kind: 'straight-line', middleRunAxis: 'vertical', anchorAxis: 'vertical' };
    }
  }

  return null;
}

/**
 * @param p0 Start point (original anchor position)
 * @param side0 Source side (original)
 * @param p1 End point (original anchor position)
 * @param side1 Target side (original)
 * @param bend Bend coordinate (x for vertical middle run, y for horizontal middle run)
 * @param routeInfo Route classification
 * @param rect0 Source activity rectangle
 * @param rect1 Target activity rectangle
 * @returns Object with {points, startSide, endSide, startT, endT} or null if not supported
 */
export function routeWithBend(
  p0: Point,
  side0: Side,
  p1: Point,
  side1: Side,
  bend: number,
  routeInfo: SimpleRouteInfo,
  rect0: Rect,
  rect1: Rect
): { points: Point[], startSide: Side, endSide: Side, startT: number, endT: number } | null {
  if (routeInfo.kind === 'z-route') {
    if (routeInfo.middleRunAxis === 'vertical') {
      const clampedBend = Math.max(p0.x + 8, Math.min(bend, p1.x - 8));
      const rawPoints: Point[] = [
        p0,
        { x: clampedBend, y: p0.y },
        { x: clampedBend, y: p1.y },
        p1
      ];
      return {
        points: cleanWaypoints(rawPoints),
        startSide: side0,
        endSide: side1,
        startT: 0.5,
        endT: 0.5
      };
    } else {
      let clampedBend = bend;
      if (side0 === 'top' || side1 === 'top') {
        const minY = Math.min(p0.y, p1.y);
        clampedBend = Math.min(bend, minY - 8);
      }
      if (side0 === 'bottom' || side1 === 'bottom') {
        const maxY = Math.max(p0.y, p1.y);
        clampedBend = Math.max(bend, maxY + 8);
      }
      const rawPoints: Point[] = [
        p0,
        { x: p0.x, y: clampedBend },
        { x: p1.x, y: clampedBend },
        p1
      ];
      return {
        points: cleanWaypoints(rawPoints),
        startSide: side0,
        endSide: side1,
        startT: 0.5,
        endT: 0.5
      };
    }
  }

  if (routeInfo.kind === 'straight-line') {
    if (routeInfo.middleRunAxis === 'horizontal') {
      let newSide0 = side0;
      let newSide1 = side1;
      let newP0 = p0;
      let newP1 = p1;
      const newT0 = 0.5;
      const newT1 = 0.5;

      if (bend < rect0.top - ANCHOR_MARGIN) {
        newSide0 = 'top';
        newP0 = sideAndTToPoint(rect0, 'top', 0.5);
      } else if (bend > rect0.top + rect0.height + ANCHOR_MARGIN) {
        newSide0 = 'bottom';
        newP0 = sideAndTToPoint(rect0, 'bottom', 0.5);
      } else {
        const rect0Right = rect0.left + rect0.width;
        const rect1Right = rect1.left + rect1.width;

        if (rect0Right <= rect1.left) {
          newSide0 = 'right';
        } else if (rect1Right <= rect0.left) {
          newSide0 = 'left';
        } else {
          const center0Y = rect0.top + rect0.height / 2;
          newSide0 = bend < center0Y ? 'top' : 'bottom';
        }
        newP0 = sideAndTToPoint(rect0, newSide0, 0.5);
      }

      if (bend < rect1.top - ANCHOR_MARGIN) {
        newSide1 = 'top';
        newP1 = sideAndTToPoint(rect1, 'top', 0.5);
      } else if (bend > rect1.top + rect1.height + ANCHOR_MARGIN) {
        newSide1 = 'bottom';
        newP1 = sideAndTToPoint(rect1, 'bottom', 0.5);
      } else {
        const rect0Right = rect0.left + rect0.width;
        const rect1Right = rect1.left + rect1.width;

        if (rect0Right <= rect1.left) {
          newSide1 = 'left';
        } else if (rect1Right <= rect0.left) {
          newSide1 = 'right';
        } else {
          const center1Y = rect1.top + rect1.height / 2;
          newSide1 = bend < center1Y ? 'top' : 'bottom';
        }
        newP1 = sideAndTToPoint(rect1, newSide1, 0.5);
      }

      if (Math.abs(bend - newP0.y) < 1 && Math.abs(bend - newP1.y) < 1) {
        return {
          points: [newP0, newP1],
          startSide: newSide0,
          endSide: newSide1,
          startT: newT0,
          endT: newT1
        };
      }

      if ((newSide0 === 'right' || newSide0 === 'left') && (newSide1 === 'right' || newSide1 === 'left')) {
        const center0Y = rect0.top + rect0.height / 2;
        const center1Y = rect1.top + rect1.height / 2;

        if (Math.abs(bend - center0Y) <= SNAP_THRESHOLD && Math.abs(bend - center1Y) <= SNAP_THRESHOLD) {
          const snapP0 = sideAndTToPoint(rect0, newSide0, 0.5);
          const snapP1 = sideAndTToPoint(rect1, newSide1, 0.5);
          return {
            points: [snapP0, snapP1],
            startSide: newSide0,
            endSide: newSide1,
            startT: 0.5,
            endT: 0.5
          };
        }
      }

      const rawPoints: Point[] = [newP0];

      if (newSide0 === 'right' || newSide0 === 'left') {
        const stubX = newSide0 === 'right' ? newP0.x + STUB_LENGTH : newP0.x - STUB_LENGTH;
        rawPoints.push({ x: stubX, y: newP0.y });
        rawPoints.push({ x: stubX, y: bend });
      } else {
        rawPoints.push({ x: newP0.x, y: bend });
      }

      if (newSide1 === 'right' || newSide1 === 'left') {
        const stubX = newSide1 === 'right' ? newP1.x + STUB_LENGTH : newP1.x - STUB_LENGTH;
        rawPoints.push({ x: stubX, y: bend });
        rawPoints.push({ x: stubX, y: newP1.y });
      } else {
        rawPoints.push({ x: newP1.x, y: bend });
      }

      rawPoints.push(newP1);

      return {
        points: cleanWaypoints(rawPoints),
        startSide: newSide0,
        endSide: newSide1,
        startT: newT0,
        endT: newT1
      };
    } else {

      let newSide0 = side0;
      let newSide1 = side1;
      let newP0 = p0;
      let newP1 = p1;
      const newT0 = 0.5;
      const newT1 = 0.5;

      if (bend < rect0.left - ANCHOR_MARGIN) {
        newSide0 = 'left';
        newP0 = sideAndTToPoint(rect0, 'left', 0.5);
      } else if (bend > rect0.left + rect0.width + ANCHOR_MARGIN) {
        newSide0 = 'right';
        newP0 = sideAndTToPoint(rect0, 'right', 0.5);
      }

      if (bend < rect1.left - ANCHOR_MARGIN) {
        newSide1 = 'left';
        newP1 = sideAndTToPoint(rect1, 'left', 0.5);
      } else if (bend > rect1.left + rect1.width + ANCHOR_MARGIN) {
        newSide1 = 'right';
        newP1 = sideAndTToPoint(rect1, 'right', 0.5);
      }

      if (Math.abs(bend - newP0.x) < 1 && Math.abs(bend - newP1.x) < 1) {
        return {
          points: [newP0, newP1],
          startSide: newSide0,
          endSide: newSide1,
          startT: newT0,
          endT: newT1
        };
      }

      if ((newSide0 === 'top' || newSide0 === 'bottom') && (newSide1 === 'top' || newSide1 === 'bottom')) {
        const center0X = rect0.left + rect0.width / 2;
        const center1X = rect1.left + rect1.width / 2;

        if (Math.abs(bend - center0X) <= SNAP_THRESHOLD && Math.abs(bend - center1X) <= SNAP_THRESHOLD) {
          const snapP0 = sideAndTToPoint(rect0, newSide0, 0.5);
          const snapP1 = sideAndTToPoint(rect1, newSide1, 0.5);
          return {
            points: [snapP0, snapP1],
            startSide: newSide0,
            endSide: newSide1,
            startT: 0.5,
            endT: 0.5
          };
        }
      }

      const rawPoints: Point[] = [newP0];

      if (newSide0 === 'top' || newSide0 === 'bottom') {
        const stubY = newSide0 === 'bottom' ? newP0.y + STUB_LENGTH : newP0.y - STUB_LENGTH;
        rawPoints.push({ x: newP0.x, y: stubY });
        rawPoints.push({ x: bend, y: stubY });
      } else {
        rawPoints.push({ x: bend, y: newP0.y });
      }

      if (newSide1 === 'top' || newSide1 === 'bottom') {
        const stubY = newSide1 === 'bottom' ? newP1.y + STUB_LENGTH : newP1.y - STUB_LENGTH;
        rawPoints.push({ x: bend, y: stubY });
        rawPoints.push({ x: newP1.x, y: stubY });
      } else {
        rawPoints.push({ x: bend, y: newP1.y });
      }

      rawPoints.push(newP1);

      return {
        points: cleanWaypoints(rawPoints),
        startSide: newSide0,
        endSide: newSide1,
        startT: newT0,
        endT: newT1
      };
    }
  }

  return null;
}

/**
 * @param points Current waypoints
 * @param routeInfo Route classification (or null for complex)
 * @returns Midpoint coordinates
 */
export function middleRunMidpoint(
  points: Point[],
  routeInfo: SimpleRouteInfo | null
): Point {
  if (points.length < 2) {
    return { x: 0, y: 0 };
  }

  if (points.length === 2) {
    return {
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2
    };
  }

  if (routeInfo && routeInfo.kind === 'z-route' && points.length === 4) {
    return {
      x: (points[1].x + points[2].x) / 2,
      y: (points[1].y + points[2].y) / 2
    };
  }

  const segs = segments(points);
  if (segs.length === 0) {
    return { x: points[0].x, y: points[0].y };
  }

  let longest = segs[0];
  for (let i = 1; i < segs.length; i++) {
    if (segs[i].length > longest.length) {
      longest = segs[i];
    }
  }

  return {
    x: (longest.a.x + longest.b.x) / 2,
    y: (longest.a.y + longest.b.y) / 2
  };
}
