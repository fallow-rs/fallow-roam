// The page's tokens of the plugin.

import { plugin } from "@earendil-works/pi-roam/v1/web";

const commonsWeb = plugin("fallow.commons");

/** The side pane "Commons" of a session: the strip board. */
export const CommonsPane = commonsWeb.sidePart<undefined>("pane");
