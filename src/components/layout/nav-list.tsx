import {
  NAV_SECTION_LABELS,
  type NavSection,
  routesBySection,
} from "@/config/navigation";

import { NavLink } from "./nav-link";

const SECTIONS: NavSection[] = ["dashboards", "finance", "system"];

/** Full navigation tree, shared by the desktop sidebar and the mobile sheet. */
export function NavList() {
  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      {SECTIONS.map((section) => (
        <div key={section} className="flex flex-col gap-1">
          <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">
            {NAV_SECTION_LABELS[section]}
          </h2>
          <ul className="flex flex-col gap-0.5">
            {routesBySection(section).map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <NavLink href={href}>
                  <Icon aria-hidden />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
