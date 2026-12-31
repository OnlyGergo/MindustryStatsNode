import React from "react";
import { formatTextLines } from "../../util/mindustry.ts";
import { ServerListItem } from "../../../../common/models/serverData.ts";
import { Link } from "@tanstack/react-router";
import { CompactStarRatingDisplay } from "../detail/StarRating.tsx";
import { MindustryText } from "../MindustryText.tsx";
import { CountryChip } from "../CountryChip.tsx";
import { listRowClass } from "../list-panel/rowClass.ts";

const ServerItem: React.FC<{
  server: ServerListItem;
  isSelected: boolean;
}> = ({ server, isSelected }) => {
  const serverData = server.currentData;

  return (
    <Link
      to="/server/$serverId"
      params={{ serverId: String(server.id) }}
      // Read by StaticServerList's search, which only has the markup.
      data-server={`${server.host}:${server.port}`}
      data-network={server.name}
      className={`${listRowClass(isSelected)} [content-visibility:auto] [contain-intrinsic-size:auto_88px]`}
    >
      <div className="flex-1 min-w-0">
        {serverData?.serverName && (
          <div className="flex items-center gap-2 min-w-0">
            {server.countryCode && <CountryChip code={server.countryCode} />}
            <span className="text-sm font-semibold text-tx truncate group-hover:underline">
              <MindustryText text={serverData.serverName} />
            </span>
          </div>
        )}

        {serverData?.description && (
          <div className="text-xs text-dim mt-0.5 line-clamp-2 break-words">
            {formatTextLines(serverData.description).map((line, i) => (
              <React.Fragment key={i}>
                {i > 0 && <br />}
                <MindustryText text={line} />
              </React.Fragment>
            ))}
          </div>
        )}

        {server.online && serverData && (
          <div className="text-xs text-dim mt-0.5 truncate">
            <MindustryText text={serverData.mapName || "Unknown"} />
          </div>
        )}
      </div>

      <div className="shrink-0 flex flex-col items-end text-right">
        <span className={server.online ? "pill-good" : "pill-bad"}>
          {server.online ? `Online · ${serverData?.ping ?? "N/A"}ms` : "Offline"}
        </span>
        {server.online && serverData && (
          <>
            <CompactStarRatingDisplay value={server.ratingScore ?? -1} className="mt-1" />
            <div className="font-head font-bold text-lg leading-tight text-acc">
              {serverData.players}
              <small className="text-dim font-normal text-[13px] font-sans"> / {serverData.playerLimit}</small>
            </div>
          </>
        )}
      </div>
    </Link>
  );
};

export default React.memo(ServerItem);
