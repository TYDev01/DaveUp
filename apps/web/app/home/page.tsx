"use client";
// Home (V3 "Your Line"): the orbit of the people you walk with. The detail of
// each relationship (results, plan, meetings) is one tap away on its own page.
import { useState } from "react";
import type { AnnouncementsDto, AssessmentHubDto, JournalListDto, LineDto, RelationshipDto } from "@daveup/shared";
import { ErrorText, Loading, Screen } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";
import { LineView } from "@/components/home/line/LineView";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { HomeUpdate } from "@/components/announcements/UpdateCard";

export default function Home() {
  const { me, ready } = useGuard();
  const [focus, setFocus] = useState(false);
  const line = useApi<LineDto>(ready ? "/line" : null);
  const rels = useApi<RelationshipDto[]>(ready ? "/relationships" : null);
  const hub = useApi<AssessmentHubDto>(ready ? "/assessments" : null);
  const journal = useApi<JournalListDto>(ready ? "/journal" : null);
  const news = useApi<AnnouncementsDto>(ready ? "/announcements" : null);
  const update = news.data?.home;

  if (!ready || !me || line.loading || rels.loading) return <Loading />;

  if (!line.data)
    return (
      <Screen nav>
        <ErrorText>{line.error?.message ?? "Could not load your line."}</ErrorText>
      </Screen>
    );

  return (
    <Screen nav={!focus} fill>
      <LineView me={me} line={line.data} rels={rels.data ?? []} hub={hub.data} journal={journal.data} focus={focus}
        onFocus={setFocus}
        update={update ? <HomeUpdate a={update} onDone={() => void news.reload()} /> : null}
        onChanged={() => {
          void line.reload();
          void rels.reload();
        }}
      />
      {!focus && <InstallPrompt where="home" />}
    </Screen>
  );
}
