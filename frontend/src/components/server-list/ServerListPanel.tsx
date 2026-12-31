import React from "react";
import { useParams } from "@tanstack/react-router";
import ServerGroup from "./ServerGroup";
import FlatServerList from "./FlatServerList";
import { serverListControls } from "./serverListControls.tsx";
import ListPanel from "../list-panel/ListPanel.tsx";
import ListFooter from "../list-panel/ListFooter.tsx";
import ListSkeleton from "../list-panel/ListSkeleton.tsx";
import { useServerList } from "../../hooks/useServerList.ts";
import ServerStatsSummary from "../navbar/ServerStatsSummary.tsx";
import { useServerListData } from "../../context/ServerListContext.tsx";
import { useBrowseLayout } from "../../context/BrowseLayoutContext.tsx";
import StaticServerList, { topOfList } from "./StaticServerList.tsx";

interface ServerListPanelProps {
  /** Below `split` the list is only shown on the index route; at `split`+ it is always shown. */
  mobileVisible: boolean;
}

const ServerListPanel: React.FC<ServerListPanelProps> = ({ mobileVisible }) => {
  const {
    serverGroups: rawServerGroups,
    totalServers,
    onlineServers,
    totalPlayers,
    staticList,
    loading,
    error,
    lastUpdated,
  } = useServerListData();

  const { expandedGroups, toggleGroupExpanded: onToggleGroup } = useBrowseLayout();

  const { networkId, serverId } = useParams({ strict: false });

  const selectedNetworkId = Number(networkId);
  const selectedServerId = Number(serverId);

  const rawServers = React.useMemo(() => {
    return Object.values(rawServerGroups).flat();
  }, [rawServerGroups]);

  const list = useServerList(rawServers);
  const { serverGroups: processedServerGroups, flatServers, searchTerm, isGrouped } = list;

  const renderList = ({ groups, flat }: ReturnType<typeof topOfList>) =>
    isGrouped ? (
      groups.map(({ name: groupName, servers }) => {
        const groupId = servers.length > 0 ? servers[0].groupId : 0;
        return (
          <ServerGroup
            key={groupName}
            name={groupName}
            servers={servers}
            expanded={expandedGroups.has(groupName)}
            onToggleExpand={onToggleGroup}
            isSelected={selectedNetworkId === groupId}
            networkId={groupId}
            selectedServerId={selectedServerId}
          />
        );
      })
    ) : (
      <FlatServerList servers={flat} selectedServerId={selectedServerId} />
    );

  // Nothing to show yet: the header counts say the SSR page had no rows (so there is no static
  // markup to keep) and the client is still fetching, possibly retrying a Cloudflare challenge.
  // totalServers comes from loader data, so server and client agree and hydration holds.
  const showSkeleton = loading && staticList && totalServers === 0 && rawServers.length === 0;

  return (
    <ListPanel
      label="server list"
      mobileVisible={mobileVisible}
      summary={<ServerStatsSummary onlineServers={onlineServers} totalServers={totalServers} totalPlayers={totalPlayers} />}
      controls={{
        searchLabel: "Search servers",
        searchTerm,
        onSearchChange: list.setSearchTerm,
        ...serverListControls(list),
      }}
      error={error ? "Failed to load server data. Please try again later." : null}
      footer={<ListFooter lastUpdated={lastUpdated} />}
    >
      {showSkeleton ? (
        <ListSkeleton label="servers" />
      ) : staticList ? (
        <StaticServerList searchTerm={searchTerm}>
          {renderList(topOfList(processedServerGroups, flatServers))}
        </StaticServerList>
      ) : (
        <div>{renderList({ groups: processedServerGroups, flat: flatServers })}</div>
      )}
    </ListPanel>
  );
};

export default ServerListPanel;
