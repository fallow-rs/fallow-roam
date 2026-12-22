// The Settings part of a Commons: the gate, what changes are compared with, Private sessions, and the agent tools.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { BoardKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { type GateMode, TOOL_NAMES } from "../model/schemas.ts";

export const SETTINGS_READ = ["settings"] as const;

const GATE_LINES = { tell: "gateTellLine", ask: "gateAskLine", off: "gateOffLine" } as const;
const TOOLS = { reach: "toolReach", crossings: "toolCrossings", rules: "toolRules", brief: "toolBrief" } as const;

export function CommonsSettings({ held, readOnly }: ThingSettingsProps<typeof BoardKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { settings } = held.data;
	const can = readOnly ? undefined : held.can.configure;
	const action = useAction(held);
	const [draft, setDraft] = useState<string>();
	const saveBase = async () => {
		const base = draft?.trim();
		if (can === undefined || base === undefined || base === "") return;
		const result = await action.run((ctx) => can.setBase({ base }, ctx));
		if (result.kind === "done") setDraft(undefined);
	};
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowNote>{t("kindNote")}</RowNote>
			<RowList>
				<PickRow
					data={{ "data-commons-gate": settings.gate }}
					description={t(GATE_LINES[settings.gate])}
					label={t("gateHeading")}
					onPick={
						can === undefined
							? undefined
							: (gate: GateMode) => void action.run((ctx) => can.setGate({ gate }, ctx))
					}
					options={[
						{ value: "tell", label: t("gateTell") },
						{ value: "ask", label: t("gateAsk") },
						{ value: "off", label: t("gateOff") },
					]}
					value={settings.gate}
				/>
				<InputRow
					data={{ "data-commons-base": "" }}
					description={t("baseLine")}
					end={
						can === undefined || draft === undefined || draft.trim() === "" || draft === settings.base ? null : (
							<Button density="compact" hierarchy="secondary" onClick={saveBase} pending={action.pending}>
								{t("save")}
							</Button>
						)
					}
					label={t("baseLabel")}
					onChange={(value) => {
						if (can !== undefined) setDraft(value);
					}}
					onSubmit={saveBase}
					value={draft ?? settings.base}
				/>
				<SwitchRow
					checked={settings.privateSessions}
					description={t("privateLine")}
					label={t("privateLabel")}
					onChange={
						can === undefined ? undefined : (on) => void action.run((ctx) => can.setPrivateSessions({ on }, ctx))
					}
				/>
			</RowList>
			<RowHeading>{t("toolsHeading")}</RowHeading>
			<RowList>
				{TOOL_NAMES.map((tool) => (
					<SwitchRow
						checked={settings.tools[tool]}
						key={tool}
						label={t(TOOLS[tool])}
						onChange={
							can === undefined ? undefined : (on) => void action.run((ctx) => can.switchTool({ tool, on }, ctx))
						}
					/>
				))}
			</RowList>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
