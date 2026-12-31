import { Link } from "@tanstack/react-router";
import { MindustryText } from "../MindustryText.tsx";

/** A map's name linking to its page. Only for maps the report has (a null id elsewhere means no page). */
export const MapLink = ({ id, name, className = "" }: { id: number; name: string; className?: string }) => (
  <Link to="/maps/$mapId" params={{ mapId: String(id) }} className={`font-semibold text-tx hover:underline ${className}`}>
    <MindustryText text={name} />
  </Link>
);
