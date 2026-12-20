import { describe, expect, test } from 'bun:test';
import { NO_NETWORK_LABEL, pivotNetworkHistory } from './networkPivot.js';

describe('pivotNetworkHistory', () => {
  test('pivots ordered rows into one column per network, keeping gaps as null', () => {
    const out = pivotNetworkHistory([
      { timestamp: '1000', group_id: '3', group_name: '[accent]Alpha', players: '12' },
      { timestamp: '1000', group_id: null, group_name: null, players: 5 },
      { timestamp: '2000', group_id: 3, group_name: '[accent]Alpha', players: null },
      { timestamp: '2000', group_id: null, group_name: null, players: 4 },
    ]);

    expect(out).toEqual({
      timestamps: [1000, 2000],
      networks: [{ id: 3, name: 'Alpha' }, { id: null, name: NO_NETWORK_LABEL }],
      players: [[12, null], [5, 4]],
    });
  });

  test('gives networks that strip to the same name distinct labels', () => {
    const out = pivotNetworkHistory([
      { timestamp: 1, group_id: 1, group_name: '[red]Same', players: 1 },
      { timestamp: 1, group_id: 2, group_name: 'Same', players: 2 },
      { timestamp: 1, group_id: 4, group_name: '[]', players: 2 },
    ]);
    expect(out.networks.map((n) => n.name)).toEqual(['Same (#1)', 'Same (#2)', 'Network 4']);
  });

  test('handles no rows', () => {
    expect(pivotNetworkHistory([])).toEqual({ timestamps: [], networks: [], players: [] });
  });
});
