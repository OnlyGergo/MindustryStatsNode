import React from "react";
import { useParams } from "@tanstack/react-router";
import ServerGroup from "./ServerGroup";
import FlatServerList from "./FlatServerList";
import ServerListControls, { CollapseToggle } from "./ServerListControls.tsx";
import ServerListFooter from "./ServerListFooter.tsx";
import { useServerList } from "../../hooks/useServerList.ts";
import ServerStatsSummary from "../navbar/ServerStatsSummary.tsx";
import { useServerListData } from "../../context/ServerListContext.tsx";
import { useBrowseLayout } from "../../context/BrowseLayoutContext.tsx";
import ServerListSkeleton from "./ServerListSkeleton.tsx";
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

  const {
    isMasterPanelCollapsed,
    expandedGroups,
    toggleGroupExpanded: onToggleGroup,
    handleToggleCollapse,
  } = useBrowseLayout();

  const { networkId, serverId } = useParams({ strict: false });

  const selectedNetworkId = Number(networkId);
  const selectedServerId = Number(serverId);

  const rawServers = React.useMemo(() => {
    return Object.values(rawServerGroups).flat();
  }, [rawServerGroups]);

  const {
    serverGroups: processedServerGroups,
    flatServers,
    searchTerm,
    isGrouped,
    hideInactiveEnabled,
    showHubs,
    sortCriteria,
    sortDirection,
    setSearchTerm,
    toggleGrouping,
    toggleHideInactive,
    toggleHubs,
    handleSortChange,
    sortOptions,
  } = useServerList(rawServers);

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

  // Collapse only exists at split+: below it the panel always renders as normal.
  let visibility: string;
  if (isMasterPanelCollapsed) visibility = mobileVisible ? "flex split:hidden" : "hidden";
  else visibility = mobileVisible ? "flex" : "hidden split:flex";

  return (
    <>
      {isMasterPanelCollapsed && (
        <div className="hidden split:block m-2 align-top">
          <CollapseToggle collapsed onClick={handleToggleCollapse} />
        </div>
      )}
      <div
        className={`relative ${visibility} w-full split:w-80 shrink-0 bg-bg split:bg-sidebg split:border-r split:border-bd flex-col h-full`}
      >
        <div className="shrink-0">
          <div className="px-3 pt-3 pb-1 split:py-2.5 split:border-b split:border-bd">
            <ServerStatsSummary
              onlineServers={onlineServers}
              totalServers={totalServers}
              totalPlayers={totalPlayers}
            />
          </div>
          <ServerListControls
            searchTerm={searchTerm}
            onSearchChange={setSearchTerm}
            isGrouped={isGrouped}
            onToggleGrouping={toggleGrouping}
            hideInactiveEnabled={hideInactiveEnabled}
            onToggleHideInactive={toggleHideInactive}
            showHubs={showHubs}
            onToggleHubs={toggleHubs}
            sortOptions={sortOptions}
            sortCriteria={sortCriteria}
            sortDirection={sortDirection}
            onSortChange={handleSortChange}
            collapsed={isMasterPanelCollapsed}
            onToggleCollapse={handleToggleCollapse}
          />
        </div>

        {/* Server List */}
        <div className="flex-1 overflow-y-auto min-h-0 pb-3 split:pb-0">
          {error && (
              <div className="mx-3 my-2 border border-bad text-bad px-3 py-2 text-sm rounded-ui">
                Failed to load server data. Please try again later.
              </div>
          )}

          {showSkeleton ? (
              <ServerListSkeleton />
          ) : staticList ? (
              <StaticServerList searchTerm={searchTerm}>
                {renderList(topOfList(processedServerGroups, flatServers))}
              </StaticServerList>
          ) : (
              <div>
                {renderList({ groups: processedServerGroups, flat: flatServers })}
              </div>
          )}
        </div>

        <ServerListFooter lastUpdated={lastUpdated} />
      </div>
    </>
  );
};

export default ServerListPanel;
