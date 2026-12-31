import { waitingList } from "@openplay/core";
import type { Player } from "@openplay/core";
import { useState } from "react";
import type { SyntheticEvent } from "react";
import { addPlayer } from "./roster.ts";

export function App() {
  const [players, setPlayers] = useState<readonly Player[]>([]);
  const [name, setName] = useState("");
  const [isDuplicate, setIsDuplicate] = useState(false);
  const waiting = waitingList(players);

  function handleSubmit(event: SyntheticEvent) {
    event.preventDefault();
    const result = addPlayer(players, name, Date.now());
    if (result.type === "added") {
      setPlayers(result.players);
      setName("");
      setIsDuplicate(false);
    } else if (result.type === "duplicate") {
      setIsDuplicate(true);
    }
  }

  return (
    <>
      <h1>Open Play 看板</h1>
      <form onSubmit={handleSubmit}>
        <label>
          選手名字
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        <button type="submit">加入</button>
      </form>
      {isDuplicate && <p role="alert">這個名字已經在名單裡</p>}
      <section aria-labelledby="waiting-list-title">
        <h2 id="waiting-list-title">等待名單</h2>
        {waiting.length === 0 ? (
          <p>還沒有選手</p>
        ) : (
          <ul>
            {waiting.map((player) => (
              <li key={player.id}>
                {player.id} {player.gamesPlayed} 場
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
