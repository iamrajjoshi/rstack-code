import type { SVGProps } from "react";

import { APP_MARK_PATH, APP_MARK_VIEWBOX } from "./appMarkPath";

const VIEW_BOX = `${APP_MARK_VIEWBOX.x} ${APP_MARK_VIEWBOX.y} ${APP_MARK_VIEWBOX.width} ${APP_MARK_VIEWBOX.height}`;

/** rstack code's mark: the app icon's pixel octopus as one colour, without its background. */
export function AppMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox={VIEW_BOX} fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <path d={APP_MARK_PATH} />
    </svg>
  );
}
