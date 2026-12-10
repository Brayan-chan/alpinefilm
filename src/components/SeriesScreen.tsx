import { uploadChunkBytes, resumeUploadOffset } from "../files/upload";
import { Player } from "./Player";
import { continueEpisode, nextEpisode } from "../playback/episodes";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { FileMode } from "expo-file-system";
import { api, messageOf } from "../api/client";
import type {
  EpisodeWatch,
  Series,
  Season,
  Episode,
  SeriesKind,
  EpisodeUpload,
} from "../types/api";
import { pickFile } from "../files/pickFile";
import { attachmentBody, posterType } from "../files/multipart";
import { colors } from "../theme/colors";
import { styles } from "../theme/styles";
import { Button, ErrorText, Field, Page } from "./ui";
import { Poster } from "./Poster";

const statusLabel: Record<string, string> = {
  draft: "Borrador",
  hidden: "Oculto",
  published: "Publicado",
  uploading: "Subiendo",
  processing: "Preparando",
  error: "Revisar video",
};
const card = {
  backgroundColor: colors.panel,
  borderRadius: 24,
  padding: 20,
  gap: 12,
  borderWidth: 1,
  borderColor: colors.border,
} as const;
type Editor = {
  kind: SeriesKind;
  item?: Series | Season | Episode;
  parent?: string;
};
export function SeriesScreen({
  initialSeries,
  admin = false,
  back,
}: {
  initialSeries?: Series;
  admin?: boolean;
  back: () => void;
}) {
  const [watch, setWatch] = useState<EpisodeWatch[]>([]),
    [playing, setPlaying] = useState<EpisodeWatch>();
  const [series, setSeries] = useState<Series | undefined>(initialSeries),
    [season, setSeason] = useState<Season>(),
    [episode, setEpisode] = useState<Episode>();
  const [items, setItems] = useState<Series[]>([]),
    [seasons, setSeasons] = useState<Season[]>([]),
    [episodes, setEpisodes] = useState<Episode[]>([]);
  const [uploads, setUploads] = useState<EpisodeUpload[]>([]),
    [editor, setEditor] = useState<Editor>();
  const [openOptions, setOpenOptions] = useState<string>();
  const [onlySaved, setOnlySaved] = useState(false);
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [pages, setPages] = useState(1);
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string>(),
    [notice, setNotice] = useState(""),
    [saved, setSaved] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const alive = useRef(true),
    serial = useRef(0),
    pause = useRef(false),
    working = useRef(false);
  const reload = useCallback(async () => {
    const ticket = ++serial.current;
    setLoading(true);
    try {
      if (!series) {
        const result = onlySaved
          ? {
              data: (await api.seriesFavorites()).filter((s) =>
                s.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
              ),
              meta: { totalPages: 1 },
            }
          : await api.series(query, page, admin);
        if (!alive.current || ticket !== serial.current) return;
        setItems(result.data);
        setPages(result.meta.totalPages);
      } else {
        const [detail, ss, us, fs] = await Promise.all([
          api.seriesDetail(series.id),
          api.seasons(series.id),
          admin ? api.episodeUploads() : Promise.resolve([]),
          admin ? Promise.resolve([]) : api.seriesFavorites(),
        ]);
        const chosen = ss.find((s) => s.id === season?.id) ?? ss[0];
        const ee = chosen ? await api.episodes(chosen.id) : [];
        const history =
          detail.status === "published" ? await api.seriesWatch(detail.id) : [];
        if (!alive.current || ticket !== serial.current) return;
        setWatch(history);
        setSeries(detail);
        setSeasons(ss);
        setSeason(chosen);
        setEpisodes(ee);
        setUploads(us);
        setSaved(fs.some((s) => s.id === series.id));
        setEpisode((previous) =>
          previous ? ee.find((e) => e.id === previous.id) : undefined,
        );
      }
      if (alive.current && ticket === serial.current) setError(undefined);
    } catch (e) {
      if (alive.current && ticket === serial.current) setError(messageOf(e));
    } finally {
      if (alive.current && ticket === serial.current) setLoading(false);
    }
  }, [series?.id, season?.id, query, page, admin, onlySaved]);
  useEffect(() => {
    const timer = setTimeout(() => void reload(), query ? 250 : 0);
    return () => {
      clearTimeout(timer);
      serial.current++;
    };
  }, [reload]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      pause.current = true;
      serial.current++;
    };
  }, []);
  const queued = uploads.some((u) =>
    ["queued", "running"].includes(u.preparation?.status ?? ""),
  );
  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(() => {
      if (!working.current) void reload();
    }, 2000);
    return () => clearInterval(timer);
  }, [queued, reload]);
  const goBack = useCallback(() => {
    if (working.current) {
      pause.current = true;
      return;
    }
    setError(undefined);
    setNotice("");
    if (playing) {
      setPlaying(undefined);
      void reload();
    } else if (editor) setEditor(undefined);
    else if (episode) setEpisode(undefined);
    else if (series && initialSeries) back();
    else if (series) {
      setSeries(undefined);
      setSeason(undefined);
      setEpisodes([]);
      setUploads([]);
    } else back();
  }, [editor, episode, series, back, playing, reload, initialSeries]);
  useEffect(() => {
    const handler = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack();
      return true;
    });
    return () => handler.remove();
  }, [goBack]);
  async function run(action: () => Promise<void>, refresh = true) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(undefined);
    setNotice("");
    try {
      await action();
      if (alive.current && refresh) await reload();
    } catch (e) {
      if (alive.current) {
        setNotice("");
        setError(messageOf(e));
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function remove(kind: SeriesKind, item: Series | Season | Episode) {
    Alert.alert(
      "Eliminar contenido",
      `¿Eliminar «${item.title || ("number" in item ? `Temporada ${item.number}` : "Serie")}»${kind === "episodes" ? " y su video" : " y todos sus capítulos y archivos"}? Esta acción no se puede deshacer.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar",
          style: "destructive",
          onPress: () =>
            void run(async () => {
              await api.deleteSeriesContent(kind, item.id);
              if (kind === "series") {
                setSeries(undefined);
                setSeason(undefined);
                setEpisode(undefined);
              }
              if (kind === "seasons") {
                setSeason(undefined);
                setEpisode(undefined);
              }
              if (kind === "episodes") setEpisode(undefined);
            }, kind !== "series"),
        },
      ],
    );
  }
  function actions(
    kind: SeriesKind,
    item: Series | Season | Episode,
    parent?: string,
  ) {
    const published = item.status === "published";
    const publish = () =>
      void run(async () => {
        await api.publishSeriesContent(
          kind,
          item.id,
          !published,
          kind === "episodes" && !published,
        );
      });
    return (
      <View style={{ gap: 10 }}>
        {kind === "episodes" &&
        "videoReady" in item &&
        item.videoReady &&
        !published &&
        !uploads.some((upload) => upload.episodeId === item.id) ? (
          <Button
            title="Publicar capítulo"
            disabled={busy}
            onPress={() =>
              Alert.alert(
                "Publicar capítulo",
                "El capítulo y su temporada quedarán visibles en el catálogo. Si la serie está oculta, también se publicará.",
                [
                  { text: "Cancelar", style: "cancel" },
                  { text: "Publicar", onPress: publish },
                ],
              )
            }
          />
        ) : null}
        <Button
          title={openOptions === item.id ? "Cerrar opciones" : "Opciones"}
          secondary
          disabled={busy}
          onPress={() =>
            setOpenOptions(openOptions === item.id ? undefined : item.id)
          }
        />
        {openOptions === item.id ? (
          <>
            <Button
              title="Editar ficha"
              secondary
              disabled={busy}
              onPress={() => setEditor({ kind, item, parent })}
            />
            {published ? (
              <Button
                title="Ocultar"
                secondary
                disabled={busy}
                onPress={publish}
              />
            ) : null}
            <Button
              title="Eliminar"
              secondary
              disabled={busy}
              onPress={() => remove(kind, item)}
            />
          </>
        ) : null}
      </View>
    );
  }
  async function uploadVideo(e: Episode, pending?: EpisodeUpload) {
    pause.current = false;
    setNotice("Selecciona el video…");
    const selected = await pickFile("*/*", () => {
      if (alive.current)
        setNotice("Copiando el video al almacenamiento temporal del teléfono…");
    });
    if (!selected) {
      setNotice("");
      return;
    }
    let handle: ReturnType<typeof selected.file.open> | undefined;
    let stage = "Preparar la subida";
    try {
      if (
        pending &&
        (pending.fileName !== selected.name ||
          pending.fileSize !== selected.size)
      )
        throw new Error(
          "Selecciona el mismo archivo, con el mismo nombre y tamaño.",
        );
      if (pause.current) return;
      stage = pending
        ? "Consultar la subida pendiente"
        : "Crear la subida en el servidor";
      setNotice(`${stage}…`);
      const u = pending
        ? await api.episodeUpload(pending.uploadId)
        : await api.createEpisodeUpload(e.id, selected.name, selected.size);
      let offset = resumeUploadOffset(u, selected);
      stage = "Abrir la copia local del video";
      handle = selected.file.open(FileMode.ReadOnly);
      setTransferring(true);
      while (offset < selected.size && !pause.current) {
        handle.offset = offset;
        const bytes = handle.readBytes(
          uploadChunkBytes(u.chunkSize, selected.size - offset),
        );
        if (!bytes.length) throw new Error("No se pudo leer el archivo.");
        stage = `Enviar fragmento desde el byte ${offset}`;
        if (alive.current)
          setNotice(
            `Subiendo capítulo: ${Math.round((offset / selected.size) * 100)}% · enviando fragmento…`,
          );
        const next = await api.uploadChunk(u.uploadId, offset, bytes);
        if (next !== offset + bytes.length)
          throw new Error(
            "La subida no confirmó el fragmento. Reanuda para continuar.",
          );
        offset = next;
        if (alive.current)
          setNotice(
            `Subiendo capítulo: ${Math.round((offset / selected.size) * 100)}%`,
          );
      }
      if (pause.current) {
        if (alive.current)
          setNotice(
            "Subida pausada. Puedes reanudarla seleccionando el mismo archivo.",
          );
        return;
      }
      stage = "Solicitar la preparación en el servidor";
      if (alive.current)
        setNotice("Subida completa. Solicitando la preparación del video…");
      await api.prepareEpisode(u.uploadId);
      if (alive.current)
        setNotice("Video recibido. Se está preparando para publicar.");
    } catch (error) {
      // A timed-out request may already have committed bytes or created the upload.
      // Recover its authoritative state; never create/re-send blindly.
      try {
        const current = await api.episodeUploads();
        if (alive.current) setUploads(current);
      } catch {
        /* Keep the original failure. */
      }
      throw new Error(
        `${stage}: ${messageOf(error)} Si aparece una subida pendiente, reanúdala; si no, pulsa Actualizar antes de intentarlo de nuevo.`,
      );
    } finally {
      try {
        handle?.close();
      } finally {
        selected.dispose();
        if (alive.current) setTransferring(false);
      }
    }
  }
  async function uploadPoster(chapter?: Episode) {
    if (!series) return;
    const file = await pickFile("image/*");
    if (!file) return;
    try {
      const limits = await api.config();
      if (file.size > limits.maxPosterBytes)
        throw new Error("La imagen supera el tamaño permitido.");
      const bytes = await file.file.bytes();
      const form = attachmentBody(
        "poster",
        file.name,
        posterType(bytes),
        bytes,
      );
      if (chapter) await api.episodePoster(chapter.id, form);
      else await api.seriesPoster(series.id, form);
      setNotice("Portada guardada.");
    } finally {
      file.dispose();
    }
  }
  function startChapter(item: EpisodeWatch | undefined) {
    if (!item) return;
    setEpisode(undefined);
    setSeason(seasons.find((s) => s.id === item.seasonId));
    setPlaying(item);
  }
  const resume = continueEpisode(watch);
  const following = playing ? nextEpisode(watch, playing.id) : undefined;
  if (playing && series)
    return (
      <Player
        kind="episode"
        movie={{
          ...playing,
          title: `${series.title} · T${playing.seasonNumber} E${playing.number} · ${playing.title}`,
        }}
        back={goBack}
        onNext={following ? () => startChapter(following) : undefined}
      />
    );
  const pending = uploads.find((u) => u.episodeId === episode?.id);
  return (
    <Page
      title={
        editor
          ? editor.item
            ? "Editar"
            : "Agregar"
          : episode
            ? episode.title
            : series
              ? series.title
              : admin
                ? "Administrar series"
                : "Series"
      }
      onBack={goBack}
    >
      <View style={{ gap: 20 }}>
        <ErrorText message={error} />
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={styles.copy}>
            {notice}
          </Text>
        ) : null}
        {loading ? <Text style={styles.copy}>Cargando…</Text> : null}
        {!editor ? (
          <Button
            title="Actualizar"
            secondary
            disabled={busy || loading}
            onPress={() => void reload()}
          />
        ) : null}
        {editor ? (
          <ContentEditor
            key={`${editor.kind}-${editor.item?.id ?? "new"}`}
            editor={editor}
            busy={busy}
            cancel={() => setEditor(undefined)}
            save={(input) =>
              void run(async () => {
                await api.saveSeriesContent(
                  editor.kind,
                  input,
                  editor.item?.id,
                  editor.parent,
                );
                setEditor(undefined);
              })
            }
          />
        ) : !series ? (
          <>
            {!admin ? (
              <Button
                title={
                  onlySaved ? "Ver todas las series" : "Ver mi lista de series"
                }
                secondary
                onPress={() => {
                  setOnlySaved((v) => !v);
                  setPage(1);
                }}
              />
            ) : null}
            <Field
              label="Buscar series"
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(1);
              }}
            />
            {admin ? (
              <Button
                title="Agregar serie"
                onPress={() => setEditor({ kind: "series" })}
              />
            ) : null}
            {!loading && !items.length ? (
              <Text style={styles.copy}>
                {query
                  ? "No encontramos series con ese título."
                  : admin
                    ? "Agrega tu primera serie para organizar sus temporadas."
                    : onlySaved
                      ? "Todavía no has guardado series."
                      : "Todavía no hay series publicadas."}
              </Text>
            ) : null}
            {items.map((item) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Abrir ${item.title}`}
                key={item.id}
                onPress={() => {
                  setSeries(item);
                  setError(undefined);
                  setNotice("");
                }}
                style={[card, { flexDirection: "row", alignItems: "center" }]}
              >
                <Poster
                  kind="series"
                  movie={item}
                  style={{ width: 90, height: 135, borderRadius: 16 }}
                />
                <View style={{ flex: 1, gap: 8 }}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={styles.cardMeta}>
                    {[item.year, ...item.genres].filter(Boolean).join(" · ")}
                  </Text>
                  {admin ? (
                    <Text style={styles.cardMeta}>
                      {statusLabel[item.status]}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            ))}
            <View style={{ gap: 10 }}>
              {page > 1 ? (
                <Button
                  title="Página anterior"
                  secondary
                  disabled={loading}
                  onPress={() => setPage((p) => p - 1)}
                />
              ) : null}
              {page < pages ? (
                <Button
                  title="Más series"
                  secondary
                  disabled={loading}
                  onPress={() => setPage((p) => p + 1)}
                />
              ) : null}
            </View>
          </>
        ) : episode ? (
          <>
            <Text style={styles.cardMeta}>
              Temporada {season?.number} · Capítulo {episode.number}
            </Text>
            <Text style={styles.copy}>
              {episode.description || "Sin descripción."}
            </Text>
            <Text style={styles.cardMeta}>
              {episode.durationSeconds
                ? `${Math.ceil(episode.durationSeconds / 60)} min`
                : "Duración pendiente"}
              {admin ? ` · ${statusLabel[episode.status]}` : ""}
            </Text>
            <Poster
              kind="episodes"
              movie={{ ...episode, posterUrl: episode.posterUrl ?? null }}
              style={{ width: "100%", height: undefined, aspectRatio: 16 / 9 }}
            />
            {watch.some((item) => item.id === episode.id) ? (
              <Button
                title="Reproducir capítulo"
                disabled={busy}
                onPress={() =>
                  startChapter(watch.find((item) => item.id === episode.id))
                }
              />
            ) : null}
            {admin ? (
              <>
                <Button
                  title="Cambiar miniatura"
                  secondary
                  disabled={busy}
                  onPress={() => void run(() => uploadPoster(episode))}
                />
                {actions("episodes", episode, season?.id)}
                {pending ? (
                  <View style={card}>
                    <Text style={styles.cardTitle}>{pending.fileName}</Text>
                    <Text style={styles.copy}>
                      {Math.round((pending.offset / pending.fileSize) * 100)}%
                      recibido
                    </Text>
                    <ErrorText
                      message={pending.preparation?.errorMessage ?? undefined}
                    />
                    {["queued", "running"].includes(
                      pending.preparation?.status ?? "",
                    ) ? (
                      <Text style={styles.copy}>Preparando video…</Text>
                    ) : (
                      <>
                        <Button
                          title={
                            pending.offset === pending.fileSize
                              ? "Preparar video"
                              : "Reanudar subida"
                          }
                          disabled={busy}
                          onPress={() =>
                            void run(async () => {
                              if (pending.offset === pending.fileSize)
                                await api.prepareEpisode(pending.uploadId);
                              else await uploadVideo(episode, pending);
                            })
                          }
                        />
                        <Button
                          title="Cancelar subida"
                          secondary
                          disabled={busy}
                          onPress={() =>
                            Alert.alert(
                              "Cancelar subida",
                              "Se eliminarán los fragmentos recibidos.",
                              [
                                { text: "Volver", style: "cancel" },
                                {
                                  text: "Cancelar subida",
                                  style: "destructive",
                                  onPress: () =>
                                    void run(async () => {
                                      await api.cancelUpload(pending.uploadId);
                                    }),
                                },
                              ],
                            )
                          }
                        />
                      </>
                    )}
                  </View>
                ) : (
                  <Button
                    title={
                      episode.videoReady ? "Reemplazar video" : "Subir video"
                    }
                    disabled={busy}
                    onPress={() => void run(() => uploadVideo(episode))}
                  />
                )}
                {transferring ? (
                  <Button
                    title="Pausar subida"
                    secondary
                    onPress={() => {
                      pause.current = true;
                    }}
                  />
                ) : null}
              </>
            ) : null}
          </>
        ) : (
          <>
            <Poster
              kind="series"
              movie={series}
              style={{ width: "100%", height: 320, borderRadius: 24 }}
            />
            <Text style={styles.cardMeta}>
              {[series.year, ...series.genres].filter(Boolean).join(" · ")}
            </Text>
            <Text style={styles.copy}>
              {series.description || "Sin descripción."}
            </Text>
            {admin ? (
              <>
                <Text style={styles.cardMeta}>
                  {statusLabel[series.status]}
                </Text>
                {actions("series", series)}
                <Button
                  title="Subir portada"
                  secondary
                  disabled={busy}
                  onPress={() => void run(() => uploadPoster())}
                />
                <Button
                  title="Agregar temporada"
                  disabled={busy}
                  onPress={() =>
                    setEditor({ kind: "seasons", parent: series.id })
                  }
                />
              </>
            ) : (
              <Button
                title={saved ? "Quitar de mi lista" : "Agregar a mi lista"}
                secondary
                disabled={busy}
                onPress={() =>
                  void run(async () => {
                    await api.seriesFavorite(series.id, !saved);
                  })
                }
              />
            )}
            {resume ? (
              <Button
                title={`${resume.positionSeconds > 0 && !resume.completed ? "Continuar" : "Reproducir"} · T${resume.seasonNumber} E${resume.number}`}
                disabled={busy}
                onPress={() => startChapter(resume)}
              />
            ) : null}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 10 }}
            >
              {seasons.map((s) => (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{
                    selected: s.id === season?.id,
                    disabled: busy,
                  }}
                  key={s.id}
                  disabled={busy}
                  onPress={() => {
                    setSeason(s);
                    setEpisodes([]);
                  }}
                  style={{
                    padding: 16,
                    borderRadius: 24,
                    backgroundColor:
                      s.id === season?.id ? colors.accent : colors.panel,
                  }}
                >
                  <Text style={{ color: colors.text }}>
                    {s.number === 0 ? "Especiales" : `Temporada ${s.number}`}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {!loading && !seasons.length ? (
              <Text style={styles.copy}>No hay temporadas disponibles.</Text>
            ) : null}
            {season ? (
              <View style={{ gap: 16 }}>
                <Text style={styles.cardTitle}>
                  {season.title || `Temporada ${season.number}`}
                </Text>
                {admin ? (
                  <>
                    <Text style={styles.cardMeta}>
                      {statusLabel[season.status]}
                    </Text>
                    {actions("seasons", season, series.id)}
                    <Button
                      title="Agregar capítulo"
                      disabled={busy}
                      onPress={() =>
                        setEditor({ kind: "episodes", parent: season.id })
                      }
                    />
                  </>
                ) : null}
                {!loading && !episodes.length ? (
                  <Text style={styles.copy}>
                    No hay capítulos disponibles en esta temporada.
                  </Text>
                ) : null}
                {episodes.map((e) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Capítulo ${e.number}: ${e.title}`}
                    disabled={busy}
                    key={e.id}
                    style={card}
                    onPress={() => {
                      setEpisode(e);
                      setNotice("");
                    }}
                  >
                    <Poster
                      kind="episodes"
                      movie={{ ...e, posterUrl: e.posterUrl ?? null }}
                      style={{
                        width: "100%",
                        height: undefined,
                        aspectRatio: 16 / 9,
                        borderRadius: 14,
                      }}
                    />
                    <Text style={styles.cardTitle}>
                      {e.number}. {e.title}
                    </Text>
                    <Text style={styles.cardMeta}>
                      {e.durationSeconds
                        ? `${Math.ceil(e.durationSeconds / 60)} min`
                        : ""}
                      {admin ? ` · ${statusLabel[e.status]}` : ""}
                    </Text>
                    {watch.find((w) => w.id === e.id)?.completed ? (
                      <Text style={styles.cardMeta}>Visto</Text>
                    ) : (watch.find((w) => w.id === e.id)?.positionSeconds ??
                        0) > 0 ? (
                      <Text style={styles.cardMeta}>En curso</Text>
                    ) : null}
                    <Text numberOfLines={2} style={styles.copy}>
                      {e.description}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        )}
      </View>
    </Page>
  );
}
function ContentEditor({
  editor,
  busy,
  save,
  cancel,
}: {
  editor: Editor;
  busy: boolean;
  save: (input: object) => void;
  cancel: () => void;
}) {
  const item = editor.item;
  const [title, setTitle] = useState(item?.title ?? ""),
    [description, setDescription] = useState(
      item && "description" in item ? item.description : "",
    ),
    [number, setNumber] = useState(
      item && "number" in item ? String(item.number) : "1",
    );
  const [year, setYear] = useState(
      item && "year" in item && item.year ? String(item.year) : "",
    ),
    [genres, setGenres] = useState(
      item && "genres" in item ? item.genres.join(", ") : "",
    ),
    [error, setError] = useState<string>();
  function submit() {
    if (editor.kind !== "seasons" && !title.trim()) {
      setError("Escribe un título.");
      return;
    }
    if (
      editor.kind !== "series" &&
      (!/^\d+$/.test(number) ||
        Number(number) < (editor.kind === "seasons" ? 0 : 1))
    ) {
      setError("Escribe un número válido.");
      return;
    }
    if (
      editor.kind === "series" &&
      year &&
      (!/^\d{4}$/.test(year) || Number(year) < 1888 || Number(year) > 2200)
    ) {
      setError("Revisa el año.");
      return;
    }
    setError(undefined);
    save(
      editor.kind === "series"
        ? {
            title: title.trim(),
            description,
            year: year ? Number(year) : null,
            genres: genres
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          }
        : editor.kind === "seasons"
          ? { title: title.trim(), number: Number(number) }
          : { title: title.trim(), description, number: Number(number) },
    );
  }
  return (
    <View style={{ gap: 18 }}>
      <ErrorText message={error} />
      <Field
        label={editor.kind === "seasons" ? "Título (opcional)" : "Título"}
        value={title}
        onChange={setTitle}
      />
      {editor.kind !== "series" ? (
        <Field
          label={
            editor.kind === "seasons"
              ? "Número de temporada (0 para especiales)"
              : "Número de capítulo"
          }
          value={number}
          onChange={setNumber}
          numeric
        />
      ) : null}
      {editor.kind !== "seasons" ? (
        <Field
          label="Descripción"
          value={description}
          onChange={setDescription}
        />
      ) : null}
      {editor.kind === "series" ? (
        <>
          <Field
            label="Año (opcional)"
            value={year}
            onChange={setYear}
            numeric
          />
          <Field
            label="Géneros separados por comas"
            value={genres}
            onChange={setGenres}
          />
        </>
      ) : null}
      <Button title="Guardar" busy={busy} onPress={submit} />
      <Button title="Cancelar" secondary disabled={busy} onPress={cancel} />
    </View>
  );
}
