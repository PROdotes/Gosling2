import os
from pathlib import Path
from typing import List, Optional, Dict, Tuple
from pydantic import BaseModel, computed_field, ConfigDict
from src.models.domain import (
    Album,
    Song,
    SongCredit,
    Tag,
    Publisher,
    AlbumCredit,
    Identity,
    ArtistName,
)
from src.engine.config import ProcessingStatus
from src.jazler.paths import normalize_path_key


def _has_jazler_path_drift(
    jazler_id: Optional[int],
    jazler_path: Optional[str],
    source_path: Optional[str],
) -> bool:
    if jazler_id is None or not jazler_path or not source_path:
        return False
    return normalize_path_key(source_path) != normalize_path_key(jazler_path)


def compute_review_blockers(
    media_name: Optional[str],
    year: Optional[int],
    has_performer: bool,
    has_composer: bool,
    has_genre: bool,
    has_publisher: bool,
    has_album: bool,
    duration_s: float,
) -> list[str]:
    """
    Single source of truth for review blockers.
    Add/remove blockers here only — both SongView and SongSlimView call this.
    """
    blockers = []
    if not media_name:
        blockers.append({"name": "title", "pill": "TTL"})
    if not year:
        blockers.append({"name": "year", "pill": "YR"})
    if not has_performer:
        blockers.append({"name": "performers", "pill": "ART"})
    if not has_composer:
        blockers.append({"name": "composers", "pill": "CMP"})
    if not has_genre:
        blockers.append({"name": "genres", "pill": "GNR"})
    if not has_publisher:
        blockers.append({"name": "publishers", "pill": "PUB"})
    if not has_album:
        blockers.append({"name": "albums", "pill": "ALB"})
    if (duration_s or 0) <= 0:
        blockers.append({"name": "duration", "pill": "DUR"})
    return blockers


def compute_album_missing_fields(
    title: Optional[str],
    release_year: Optional[int],
    album_type: Optional[str],
    display_artist: Optional[str],
    display_publisher: Optional[str],
) -> list[dict]:
    """
    Single source of truth for album completeness pills.
    Mirrors compute_review_blockers() abbreviations so Songs and Albums share
    one visual vocabulary.
    """
    missing = []
    if not title:
        missing.append({"name": "title", "pill": "TTL"})
    if not display_artist:
        missing.append({"name": "artist", "pill": "ART"})
    if not release_year:
        missing.append({"name": "year", "pill": "YR"})
    if not display_publisher:
        missing.append({"name": "publisher", "pill": "PUB"})
    if not album_type:
        missing.append({"name": "type", "pill": "TYP"})
    return missing


PROCESSING_STATUS_MAP: Dict[int, Tuple[str, str]] = {
    ProcessingStatus.REVIEWED: ("Reviewed", "success"),
    ProcessingStatus.NEEDS_REVIEW: ("Needs Review", "warning"),
    ProcessingStatus.PENDING_ENRICHMENT: ("Enriching", "info"),
    ProcessingStatus.CONVERTING: ("Converting", "info"),
}

INGESTION_STATUS_MAP: Dict[str, Tuple[str, str]] = {
    "NEW": ("New File", "success"),
    "INGESTED": ("Added to Library", "success"),
    "CONVERTING": ("Converting (WAV\u2192MP3)", "info"),
    "PENDING_CONVERT": ("WAV \u2014 Awaiting Conversion", "info"),
    "ALREADY_EXISTS": ("Already in Library", "warning"),
    "CONFLICT": ("Needs Attention", "error"),
    "ERROR": ("Error", "error"),
}


def format_file_size(size_bytes: int) -> str:
    if size_bytes < 1024:
        return f"{size_bytes} B"
    elif size_bytes < 1024 * 1024:
        return f"{size_bytes / 1024:.1f} KB"
    else:
        return f"{size_bytes / (1024 * 1024):.1f} MB"


class SongAlbumView(BaseModel):
    """View-model for Album associations."""

    source_id: Optional[int] = None
    album_id: Optional[int] = None
    album_title: str
    is_primary: bool = False
    track_number: Optional[int] = None
    disc_number: Optional[int] = None
    album_type: Optional[str] = None
    release_year: Optional[int] = None
    album_publishers: List[Publisher] = []
    credits: List[AlbumCredit] = []
    song_count: Optional[int] = None  # Active songs on this album (duplicate cue)
    universal: bool = True  # Multi-edit: False = on some but not all selected songs

    @computed_field
    @property
    def display_publisher(self) -> str:
        """Name(s) of the album-level publishers with parent hierarchy."""
        if not self.album_publishers:
            return ""

        display_names = []
        for p in self.album_publishers:
            name = p.name
            if p.parent_name:
                name = f"{name} ({p.parent_name})"
            display_names.append(name)

        return ", ".join(display_names)

    @computed_field
    @property
    def display_title(self) -> str:
        """Standardized presentation including track/disc context."""
        resolved = self.album_title or "Unknown Album"
        context = ""
        if (self.disc_number or 1) > 1:
            context = f"{self.disc_number}-"

        if self.track_number:
            context += f"{self.track_number:02d} "

        if context:
            return f"[{context.strip()}] {resolved}"
        return resolved


class SongSlimView(BaseModel):
    """Lightweight view-model for song list results. No hydration required."""

    id: int
    media_name: str
    title: str
    source_path: Optional[str] = None
    duration_s: float
    year: Optional[int] = None
    bpm: Optional[int] = None
    isrc: Optional[str] = None
    is_active: bool = False
    is_deleted: bool = False
    processing_status: int
    display_artist: Optional[str] = None
    primary_genre: Optional[str] = None
    has_performer: bool = False
    has_composer: bool = False
    has_genre: bool = False
    has_publisher: bool = False
    has_album: bool = False
    jazler_id: Optional[int] = None
    jazler_path: Optional[str] = None
    age_days: Optional[int] = None

    @computed_field
    @property
    def jazler_path_drift(self) -> bool:
        return _has_jazler_path_drift(
            self.jazler_id, self.jazler_path, self.source_path
        )

    @computed_field
    @property
    def review_blockers(self) -> list[dict]:
        return compute_review_blockers(
            media_name=self.media_name,
            year=self.year,
            has_performer=self.has_performer,
            has_composer=self.has_composer,
            has_genre=self.has_genre,
            has_publisher=self.has_publisher,
            has_album=self.has_album,
            duration_s=self.duration_s,
        )

    @computed_field
    @property
    def formatted_duration(self) -> str:
        if not self.duration_s:
            return "0:00"
        total_seconds = int(self.duration_s)
        minutes = total_seconds // 60
        seconds = total_seconds % 60
        return f"{minutes}:{seconds:02d}"

    @computed_field
    @property
    def display_title(self) -> str:
        return self.title or self.media_name or "Untitled"

    @computed_field
    @property
    def status_label(self) -> str:
        entry = PROCESSING_STATUS_MAP.get(self.processing_status)
        return entry[0] if entry else "Unknown"

    @computed_field
    @property
    def status_severity(self) -> str:
        entry = PROCESSING_STATUS_MAP.get(self.processing_status)
        return entry[1] if entry else "neutral"

    @classmethod
    def from_domain(cls, song: "Song") -> "SongSlimView":
        performers = [c for c in song.credits if c.role_name == "Performer"]
        composers = [c for c in song.credits if c.role_name == "Composer"]
        primary_genre_tag = next((t for t in song.tags if t.category == "Genre"), None)
        return cls(
            id=song.id,
            media_name=song.media_name,
            title=song.media_name,
            source_path=song.source_path,
            duration_s=song.duration_s,
            year=song.year,
            bpm=song.bpm,
            isrc=song.isrc,
            is_active=song.is_active,
            processing_status=song.processing_status,
            display_artist=performers[0].display_name if performers else None,
            primary_genre=primary_genre_tag.name if primary_genre_tag else None,
            has_performer=bool(performers),
            has_composer=bool(composers),
            has_genre=primary_genre_tag is not None,
            has_publisher=bool(song.publishers),
            has_album=bool(song.albums),
            jazler_id=song.jazler_id,
            jazler_path=song.jazler_path,
            age_days=song.age_days,
        )

    @classmethod
    def from_row(cls, row: dict) -> "SongSlimView":
        return cls(
            id=row["SourceID"],
            media_name=row["MediaName"],
            title=row["MediaName"],  # TODO: needs looking into, same for other titles
            source_path=row["SourcePath"],
            duration_s=float(row["SourceDuration"] or 0),
            year=row["RecordingYear"],
            bpm=row["TempoBPM"],
            isrc=row["ISRC"],
            is_active=bool(row["IsActive"]),
            is_deleted=bool(row.get("IsDeleted", 0)),
            processing_status=row["ProcessingStatus"],
            display_artist=row["DisplayArtist"],
            primary_genre=row["PrimaryGenre"],
            has_performer=bool(row.get("has_performer", 0)),
            has_composer=bool(row.get("has_composer", 0)),
            has_genre=bool(row["PrimaryGenre"]),
            has_publisher=bool(row.get("has_publisher", 0)),
            has_album=bool(row.get("has_album", 0)),
            jazler_id=row.get("JazlerID"),
            jazler_path=row.get("JazlerPath"),
            age_days=row.get("age_days"),
        )


class SongFilterResultView(BaseModel):
    """GET /songs/filter result. hidden = songs the search text alone would
    show that the filters leave out (0 when there is no search text or no
    filter)."""

    songs: List[SongSlimView]
    hidden: int


_REJECTED_PREFIX = "REJECTED"


def _is_rejected_note(notes: Optional[str]) -> bool:
    # Bare "REJECTED" (no colon/reason) exists in legacy rows and still counts.
    return bool(notes) and notes.startswith(_REJECTED_PREFIX)


def _reject_reason_from_note(notes: Optional[str]) -> Optional[str]:
    if not _is_rejected_note(notes):
        return None
    reason = notes[len(_REJECTED_PREFIX) :].lstrip(":").strip()
    return reason or None


class DeletedSongView(BaseModel):
    """Bare view-model for a soft-deleted song (rejected or plain-deleted). All
    credit/album/tag/publisher links are hard-deleted at delete time (see
    delete_song_links), so there is nothing to hydrate — this is deliberately
    just the raw row."""

    id: int
    media_name: str
    source_path: Optional[str] = None
    duration_s: float
    year: Optional[int] = None
    bpm: Optional[int] = None
    isrc: Optional[str] = None
    notes: Optional[str] = None
    estimated_original_path: Optional[str] = None
    original_exists: bool = False

    @computed_field
    @property
    def is_rejected(self) -> bool:
        return _is_rejected_note(self.notes)

    @computed_field
    @property
    def reject_reason(self) -> Optional[str]:
        return _reject_reason_from_note(self.notes)

    @classmethod
    def from_row(cls, row: dict) -> "DeletedSongView":
        return cls(
            id=row["SourceID"],
            media_name=row["MediaName"],
            source_path=row["SourcePath"],
            duration_s=float(row["SourceDuration"] or 0),
            year=row["RecordingYear"],
            bpm=row["TempoBPM"],
            isrc=row["ISRC"],
            notes=row["SourceNotes"],
            estimated_original_path=row.get("OriginPath"),
        )


class SongView(BaseModel):
    """View-model for Song data, including computed presentation fields."""

    # Core Data from Song
    id: Optional[int] = None
    media_name: str
    title: str
    source_path: str
    duration_s: float
    audio_hash: Optional[str] = None
    processing_status: Optional[int] = None
    is_active: bool = False
    notes: Optional[str] = None
    bpm: Optional[int] = None
    year: Optional[int] = None
    isrc: Optional[str] = None

    # Hydrated Metadata
    credits: List[SongCredit] = []
    albums: List[SongAlbumView] = []
    publishers: List[Publisher] = []
    tags: List[Tag] = []
    raw_tags: Dict[str, List[str]] = {}
    projected_path: Optional[str] = None
    needs_organization: bool = False
    estimated_original_path: Optional[str] = None
    original_exists: bool = False
    jazler_id: Optional[int] = None
    jazler_path: Optional[str] = None
    age_days: Optional[int] = None

    # Multi-edit: scalar fields that disagree across the selection, mapped to
    # their distinct values (None = empty on some songs). Empty for single songs.
    mixed_fields: Dict[str, List] = {}

    # Computed backend fields for frontend logic
    @computed_field
    @property
    def file_exists(self) -> bool:
        return bool(self.source_path and os.path.exists(self.source_path))

    @computed_field
    @property
    def jazler_path_drift(self) -> bool:
        return _has_jazler_path_drift(
            self.jazler_id, self.jazler_path, self.source_path
        )

    @computed_field
    @property
    def is_in_staging(self) -> bool:
        """True if the song's source_path is in the staging directory."""
        from src.engine.config import STAGING_DIR

        return bool(self.source_path) and str(self.source_path).lower().startswith(
            str(STAGING_DIR).lower()
        )

    @computed_field
    @property
    def can_activate(self) -> bool:
        """True if the song can be activated (processing_status == REVIEWED)."""
        return self.processing_status == ProcessingStatus.REVIEWED

    @computed_field
    @property
    def available_actions(self) -> List[str]:
        """List of available actions based on current state."""
        actions = []
        if (
            self.processing_status == ProcessingStatus.NEEDS_REVIEW
            and not self.review_blockers
        ):
            actions.append("mark_reviewed")
        if self.processing_status == ProcessingStatus.REVIEWED and self.is_in_staging:
            actions.append("move_to_library")
            actions.append("unreview")
        elif (
            self.processing_status == ProcessingStatus.REVIEWED
            and self.needs_organization
        ):
            actions.append("refile")
        return actions

    @classmethod
    def from_domain(cls, song: Song) -> "SongView":
        """Factory to create a view-model from a domain model."""
        data = song.model_dump()
        data["title"] = song.title

        # Map domain albums to album views
        data["albums"] = [SongAlbumView(**a.model_dump()) for a in song.albums]
        # Ensure projected path and needs_organization are explicitly passed
        data["projected_path"] = song.projected_path
        data["needs_organization"] = song.needs_organization
        return cls(**data)

    @computed_field
    @property
    def duration_ms(self) -> int:
        """Legacy compatibility field for API consumers."""
        return int(self.duration_s * 1000)

    @computed_field
    @property
    def formatted_duration(self) -> str:
        """MM:SS formatting for UI displays."""
        if not self.duration_s:
            return "0:00"

        total_seconds = int(self.duration_s)
        minutes = total_seconds // 60
        seconds = total_seconds % 60
        return f"{minutes}:{seconds:02d}"

    @computed_field
    @property
    def display_artist(self) -> Optional[str]:
        """
        Joined primary performer names.
        Returns None if no Performer exists.
        STRICT: Never fallback to Composer/Producer/etc.
        """
        if not self.credits:
            return None

        # 1. Filter to Performers only
        performers = [
            c.display_name for c in self.credits if c.role_name == "Performer"
        ]
        if not performers:
            return None

        # 2. Deduplicate while preserving order (avoid 'clever' comprehensions)
        unique_names = []
        for name in performers:
            if name not in unique_names:
                unique_names.append(name)

        if len(unique_names) > 1:
            return ", ".join(unique_names)
        return unique_names[0]

    @computed_field
    @property
    def primary_genre(self) -> Optional[str]:
        """
        Picks the headline genre for the UI badge.
        Only considers tags with category='Genre'.
        Priority:
        1. Genre tag explicitly marked as is_primary=True.
        2. First tag with category 'Genre'.
        """
        if not self.tags:
            return None

        genre_tags = [
            t for t in self.tags if t.category and t.category.lower() == "genre"
        ]

        # 1. Explicit primary Genre tag wins
        for t in genre_tags:
            if t.is_primary:
                return t.name

        # 2. First Genre tag wins if no explicit primary
        if genre_tags:
            return genre_tags[0].name
        return None

    @computed_field
    @property
    def review_blockers(self) -> list[dict]:
        return compute_review_blockers(
            media_name=self.media_name,
            year=self.year,
            has_performer=any(c.role_name == "Performer" for c in self.credits),
            has_composer=any(c.role_name == "Composer" for c in self.credits),
            has_genre=any(
                t.category and t.category.lower() == "genre" for t in self.tags
            ),
            has_publisher=bool(self.publishers),
            has_album=bool(self.albums),
            duration_s=self.duration_s,
        )

    @computed_field
    @property
    def display_title(self) -> str:
        return self.title or self.media_name or "Untitled"

    @computed_field
    @property
    def status_label(self) -> str:
        if self.processing_status is None:
            return "Unknown"
        entry = PROCESSING_STATUS_MAP.get(self.processing_status)
        return entry[0] if entry else "Unknown"

    @computed_field
    @property
    def status_severity(self) -> str:
        if self.processing_status is None:
            return "neutral"
        entry = PROCESSING_STATUS_MAP.get(self.processing_status)
        return entry[1] if entry else "neutral"

    @computed_field
    @property
    def credits_by_role(self) -> Dict[str, List[str]]:
        grouped: Dict[str, List[str]] = {}
        for c in self.credits:
            grouped.setdefault(c.role_name, []).append(c.display_name)
        return grouped


class AlbumSlimView(BaseModel):
    """Lightweight view-model for album list results. No tracklist or full hydration."""

    id: int
    title: str
    album_type: Optional[str] = None
    release_year: Optional[int] = None
    display_artist: Optional[str] = None
    display_publisher: Optional[str] = None
    song_count: int = 0
    expected_track_count: int = 0

    @computed_field
    @property
    def can_delete(self) -> bool:
        """True if no songs are linked to this album."""
        return self.song_count == 0

    @computed_field
    @property
    def missing_fields(self) -> list[dict]:
        """Missing metadata pills, mirroring SongSlimView.review_blockers."""
        return compute_album_missing_fields(
            title=self.title,
            release_year=self.release_year,
            album_type=self.album_type,
            display_artist=self.display_artist,
            display_publisher=self.display_publisher,
        )

    @computed_field
    @property
    def is_suspect_single(self) -> bool:
        """True when a Single has more than one song (likely mistyped or merged)."""
        return self.album_type == "Single" and self.song_count > 1

    @classmethod
    def from_row(cls, row: dict) -> "AlbumSlimView":
        return cls(
            id=row["AlbumID"],
            title=row["AlbumTitle"],
            album_type=row["AlbumType"],
            release_year=row["ReleaseYear"],
            display_artist=row["DisplayArtist"],
            display_publisher=row["DisplayPublisher"],
            song_count=row["SongCount"],
            expected_track_count=row.get("ExpectedTrackCount", row["SongCount"]),
        )


class AlbumTrackView(SongSlimView):
    """SongSlimView enriched with its track/disc position and primary flag on a specific album."""

    track_number: Optional[int] = None
    disc_number: Optional[int] = None
    is_primary: bool = False

    @classmethod
    def from_domain_for_album(
        cls, song: "Song", album_id: Optional[int]
    ) -> "AlbumTrackView":
        base = SongSlimView.from_domain(song)
        link = (
            next((a for a in song.albums if a.album_id == album_id), None)
            if album_id is not None
            else None
        )
        base_data = {k: getattr(base, k) for k in SongSlimView.model_fields}
        return cls(
            **base_data,
            track_number=link.track_number if link else None,
            disc_number=link.disc_number if link else None,
            is_primary=bool(link.is_primary) if link else False,
        )


class AlbumView(BaseModel):
    """View-model for album directory records."""

    id: Optional[int] = None
    title: str
    album_type: Optional[str] = None
    release_year: Optional[int] = None
    publishers: List[Publisher] = []
    credits: List[AlbumCredit] = []
    songs: List[AlbumTrackView] = []

    @classmethod
    def from_domain(cls, album: Album) -> "AlbumView":
        """Maps a domain Album to its view-model. Note: excludes 'songs' from base dump but re-attaches track views."""
        data = album.model_dump(exclude={"songs"})
        data["songs"] = [
            AlbumTrackView.from_domain_for_album(song, album.id) for song in album.songs
        ]
        return cls(**data)

    @computed_field
    @property
    def display_publisher(self) -> str:
        if not self.publishers:
            return ""

        display_names = []
        for publisher in self.publishers:
            name = publisher.name
            if publisher.parent_name:
                name = f"{name} ({publisher.parent_name})"
            display_names.append(name)
        return ", ".join(display_names)

    @computed_field
    @property
    def display_artist(self) -> Optional[str]:
        """
        Joined performer names for the album.
        Returns None if no Performer exists.
        STRICT: Never fallback to Composer/Producer/etc.
        """
        if not self.credits:
            return None

        # 1. Performer roles only
        performers = [
            credit.display_name
            for credit in self.credits
            if credit.role_name == "Performer"
        ]
        if not performers:
            return None

        # 2. Simple deduplication while preserving order
        unique_names = []
        for name in performers:
            if name not in unique_names:
                unique_names.append(name)
        return ", ".join(unique_names)

    @computed_field
    @property
    def song_count(self) -> int:
        return len(self.songs)

    @computed_field
    @property
    def expected_track_count(self) -> int:
        """Expected track total summed across discs as max(disc_song_count, max_track_number)."""
        if not self.songs:
            return 0
        per_disc: Dict[int, List[int]] = {}
        for song in self.songs:
            disc_key = (
                song.disc_number if (song.disc_number and song.disc_number > 0) else 0
            )
            per_disc.setdefault(disc_key, []).append(
                song.track_number
                if (song.track_number and song.track_number > 0)
                else 0
            )
        return sum(max(len(tracks), max(tracks)) for tracks in per_disc.values())

    @computed_field
    @property
    def can_delete(self) -> bool:
        return self.song_count == 0

    @computed_field
    @property
    def missing_fields(self) -> list[dict]:
        """Missing metadata pills, mirroring AlbumSlimView.missing_fields."""
        return compute_album_missing_fields(
            title=self.title,
            release_year=self.release_year,
            album_type=self.album_type,
            display_artist=self.display_artist,
            display_publisher=self.display_publisher,
        )

    @computed_field
    @property
    def is_suspect_single(self) -> bool:
        """True when a Single has more than one song (likely mistyped or merged)."""
        return self.album_type == "Single" and self.song_count > 1


class TagView(BaseModel):
    """View-model for tag detail."""

    id: Optional[int] = None
    name: str
    category: Optional[str] = None
    song_count: int = 0

    @computed_field
    @property
    def can_delete(self) -> bool:
        """True if no songs are linked to this tag."""
        return self.song_count == 0


class PublisherView(BaseModel):
    """View-model for publisher detail."""

    id: Optional[int] = None
    name: str
    parent_name: Optional[str] = None
    sub_publishers: List["PublisherView"] = []
    song_count: int = 0
    album_count: int = 0

    @computed_field
    @property
    def can_delete(self) -> bool:
        """True if no songs or albums are linked to this publisher."""
        return self.song_count == 0 and self.album_count == 0

    @computed_field
    @property
    def display_label(self) -> str:
        if self.parent_name:
            return f"{self.name} ({self.parent_name})"
        return self.name


class ArtistChipView(BaseModel):
    """Lightweight view-model for picker results and chips.

    One row per ArtistName. Carries the NameID, its display label, and the
    IdentityID that currently owns it. Distinct from IdentityView so the
    picker never sees identity-level fields and the wire ID is unambiguously
    a NameID.
    """

    name_id: int
    display_name: str
    owner_identity_id: int


class IdentitySlimView(BaseModel):
    """Lightweight view-model for identity list/search results. No aliases/members/groups hydration."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    type: str
    display_name: Optional[str] = None
    legal_name: Optional[str] = None
    song_count: int = 0
    album_count: int = 0

    @computed_field
    @property
    def can_delete(self) -> bool:
        """True if no songs or albums are linked to this identity."""
        return self.song_count == 0 and self.album_count == 0

    @classmethod
    def from_row(cls, row: dict) -> "IdentitySlimView":
        return cls(
            id=row["IdentityID"],
            type=row["IdentityType"],
            display_name=row.get("DisplayName"),
            legal_name=row.get("LegalName"),
            song_count=row.get("SongCount", 0),
            album_count=row.get("AlbumCount", 0),
        )


class IdentityView(BaseModel):
    """View-model for the bidirectional artist tree."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    type: str
    display_name: Optional[str] = None
    legal_name: Optional[str] = None
    aliases: List[ArtistName] = []  # Can reuse domain model here as it's simple
    song_count: int = 0
    album_count: int = 0

    # Recursive connections
    members: List["IdentityView"] = []
    groups: List["IdentityView"] = []

    @computed_field
    @property
    def can_delete(self) -> bool:
        """True if no songs or albums are linked to this identity."""
        return self.song_count == 0 and self.album_count == 0

    @computed_field
    @property
    def resolved_name(self) -> str:
        return self.display_name or self.legal_name or "Unknown"

    @classmethod
    def from_domain(cls, identity: Identity) -> "IdentityView":
        """Factory to convert a domain Identity tree into a view model."""
        data = identity.model_dump()
        data["members"] = []
        data["groups"] = []

        # Recursive mapping for members
        if identity.members:
            data["members"] = [cls.from_domain(m) for m in identity.members]

        # Recursive mapping for groups
        if identity.groups:
            data["groups"] = [cls.from_domain(g) for g in identity.groups]

        return cls(**data)


# --- Song Update Request Bodies ---


class SongScalarUpdate(BaseModel):
    media_name: Optional[str] = None
    year: Optional[int] = None
    bpm: Optional[int] = None
    isrc: Optional[str] = None
    processing_status: Optional[int] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None


class AddCreditBody(BaseModel):
    display_name: str
    role_name: str
    identity_id: Optional[int] = None


class UpdateCreditNameBody(BaseModel):
    display_name: str


class AddAlbumBody(BaseModel):
    album_id: Optional[int] = None
    title: Optional[str] = None
    album_type: Optional[str] = None
    release_year: Optional[int] = None
    track_number: Optional[int] = None
    disc_number: Optional[int] = None


class UpdateAlbumLinkBody(BaseModel):
    track_number: Optional[int] = None
    disc_number: Optional[int] = None


class UpdateAlbumBody(BaseModel):
    title: Optional[str] = None
    album_type: Optional[str] = None
    release_year: Optional[int] = None


class AddAlbumCreditBody(BaseModel):
    display_name: str
    role_name: Optional[str] = "Performer"
    identity_id: Optional[int] = None


class AddTagBody(BaseModel):
    tag_name: Optional[str] = None
    category: Optional[str] = None
    tag_id: Optional[int] = None
    raw_tag: Optional[str] = None  # Parsed server-side if provided (DT-1, DT-2)


class UpdateTagBody(BaseModel):
    tag_name: str
    category: str


class AddPublisherBody(BaseModel):
    publisher_name: Optional[str] = None
    publisher_id: Optional[int] = None


class AddAlbumPublisherBody(BaseModel):
    """Payload for adding a publisher to an album. Enforces 1:1 relation."""

    publisher_name: Optional[str] = None
    publisher_id: Optional[int] = None


class UpdatePublisherBody(BaseModel):
    publisher_name: str


class SetPublisherParentBody(BaseModel):
    parent_id: Optional[int]


class IngestionCheckRequest(BaseModel):
    """Payload for the dry-run ingestion check."""

    file_path: str


class IngestionReportView(BaseModel):
    """The result of a dry-run ingestion check or an actual ingestion attempt."""

    status: str  # NEW, ALREADY_EXISTS, CONFLICT, ERROR
    match_type: Optional[str] = None  # "HASH", "PATH", "METADATA"
    message: Optional[str] = None
    song: Optional[SongView] = None

    # Conflict/Ghost Metadata (Populated on 409 CONFLICT)
    ghost_id: Optional[int] = None
    title: Optional[str] = None
    duration_s: Optional[float] = None
    year: Optional[int] = None
    isrc: Optional[str] = None
    notes: Optional[str] = None
    staged_path: Optional[str] = None

    # Original source file (Populated on ALREADY_EXISTS from drop/scan paths)
    original_path: Optional[str] = None
    original_exists: Optional[bool] = None

    # Incoming file's own parsed metadata (Populated on METADATA-match ALREADY_EXISTS,
    # so the UI can show what was scanned next to what it matched)
    incoming_title: Optional[str] = None
    incoming_artist: Optional[str] = None

    @computed_field
    @property
    def is_rejected(self) -> bool:
        return _is_rejected_note(self.notes)

    @computed_field
    @property
    def reject_reason(self) -> Optional[str]:
        return _reject_reason_from_note(self.notes)

    @computed_field
    @property
    def status_label(self) -> str:
        entry = INGESTION_STATUS_MAP.get(self.status)
        return entry[0] if entry else self.status

    @computed_field
    @property
    def status_severity(self) -> str:
        entry = INGESTION_STATUS_MAP.get(self.status)
        return entry[1] if entry else "neutral"

    @computed_field
    @property
    def formatted_duration(self) -> str:
        if self.duration_s is None:
            return "Unknown"
        total_seconds = int(self.duration_s)
        minutes = total_seconds // 60
        seconds = total_seconds % 60
        return f"{minutes}:{seconds:02d}"

    @computed_field
    @property
    def display_title(self) -> str:
        if self.status == "CONFLICT" and self.title:
            return self.title
        if self.song and self.song.media_name:
            return self.song.media_name
        if self.staged_path:
            return Path(self.staged_path).name
        return "Unknown Title"


class FolderScanRequest(BaseModel):
    """Payload for server-side folder scanning."""

    folder_path: str
    recursive: bool = True
    in_place: bool = False


class IngestStatusModel(BaseModel):
    """The 'Whole Model' for the triple-badge system (Orange/Green/Red)."""

    pending: int = 0
    success: int = 0
    action: int = 0
    # Optional list of recent results to hydrate the UI results list
    results: List[IngestionReportView] = []


class BatchIngestReport(BaseModel):
    """The result of a batch ingestion operation."""

    total_files: int
    ingested: int
    duplicates: int
    conflicts: int = 0
    errors: int
    results: List[IngestionReportView]
    pending_conversion: List[str] = []


class CleanupOriginalRequest(BaseModel):
    """Request to physically delete an original source file."""

    file_path: Optional[str] = None
    song_id: Optional[int] = None


PublisherView.model_rebuild()
IdentityView.model_rebuild()
SongAlbumView.model_rebuild()
SongView.model_rebuild()
AlbumView.model_rebuild()
IngestionReportView.model_rebuild()
BatchIngestReport.model_rebuild()
IngestStatusModel.model_rebuild()
