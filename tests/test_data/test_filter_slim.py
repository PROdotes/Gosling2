"""
Repository tests for SongRepository.filter_slim and get_filter_values.

populated_db reference (filter-relevant data):
  Songs:
    1: "Smells Like Teen Spirit"  status=0(done) year=1991  Performer:Nirvana       Publisher:DGC Records  Tags:Grunge/Genre,Energetic/Mood,English/Jezik
    2: "Everlong"                 status=0(done) year=1997  Performer:Foo Fighters  (no song publisher)    Tags:90s/Era
    3: "Range Rover Bitch"        status=0(done) year=2016  Performer:Taylor Hawkins
    4: "Grohlton Theme"           status=0(done) year=None  Performer:Grohlton       Tags:Electronic/Style
    5: "Pocketwatch Demo"         status=0(done) year=1992  Performer:Late!
    6: "Dual Credit Track"        status=0(done)            Performer:Dave Grohl, Composer:Taylor Hawkins
    7: "Hollow Song"              status=1(not done)         NO credits, NO publisher, NO genre tag
    8: "Joint Venture"            status=0(done)            Performers:Dave Grohl+Taylor Hawkins
    9: "Priority Test"            status=1(not done)         NO credits, NO publisher   Tags:Grunge/Genre(not primary),AltRock/Genre(primary)

  Filter values:
    artists (Performer role): Dave Grohl, Foo Fighters, Grohlton, Late!, Nirvana, Taylor Hawkins
    contributors (all roles): Dave Grohl, Foo Fighters, Grohlton, Late!, Nirvana, Taylor Hawkins
    years: [2016, 1997, 1992, 1991]
    decades: [2010, 1990]
    genres: [Alt Rock, Grunge, Rock]
    albums: [Nevermind, The Colour and the Shape]
    publishers: [DGC Records]
    tag_categories: {Era: [90s], Jezik: [English], Mood: [Energetic], Style: [Electronic]}
"""

import sqlite3
import pytest
from src.data.song_repository import SongRepository


@pytest.fixture
def repo(populated_db):
    return SongRepository(populated_db)


# ---------------------------------------------------------------------------
# get_filter_values
# ---------------------------------------------------------------------------


class TestGetFilterValues:
    def test_returns_expected_keys(self, repo):
        fv = repo.get_filter_values()
        for key in (
            "artists",
            "contributors",
            "years",
            "decades",
            "genres",
            "albums",
            "publishers",
            "tag_categories",
        ):
            assert key in fv, f"Missing key: {key}"

    def test_artists_are_performers_only(self, repo):
        fv = repo.get_filter_values()
        artists = set(fv["artists"])
        # Performer-credited names in the DB
        assert "Nirvana" in artists
        assert "Foo Fighters" in artists
        assert "Taylor Hawkins" in artists
        assert "Dave Grohl" in artists
        assert "Grohlton" in artists
        assert "Late!" in artists

    def test_contributors_includes_composers(self, repo):
        # Taylor Hawkins has a Composer credit on song 6 — must appear
        fv = repo.get_filter_values()
        assert "Taylor Hawkins" in fv["contributors"]

    def test_years_sorted_descending(self, repo):
        fv = repo.get_filter_values()
        years = fv["years"]
        assert years == sorted(years, reverse=True), f"Years not sorted desc: {years}"

    def test_years_values(self, repo):
        fv = repo.get_filter_values()
        assert set(fv["years"]) == {1991, 1992, 1997, 2016}

    def test_decades(self, repo):
        fv = repo.get_filter_values()
        assert set(fv["decades"]) == {1990, 2010}

    def test_genres_only_genre_category(self, repo):
        fv = repo.get_filter_values()
        # Only Genre-category tags
        assert set(fv["genres"]) == {"Grunge", "Alt Rock", "Rock"}
        # Non-genre tags must NOT appear in genres
        assert "Energetic" not in fv["genres"]
        assert "90s" not in fv["genres"]

    def test_albums(self, repo):
        fv = repo.get_filter_values()
        assert set(fv["albums"]) == {"Nevermind", "The Colour and the Shape"}

    def test_publishers(self, repo):
        fv = repo.get_filter_values()
        # Only DGC Records has a RecordingPublishers link
        assert fv["publishers"] == ["DGC Records"]

    def test_tag_categories_excludes_genre(self, repo):
        fv = repo.get_filter_values()
        cats = fv["tag_categories"]
        # Genre is promoted to top-level genres list; must NOT appear as a tag category
        assert "Genre" not in cats
        assert "Era" in cats and "90s" in cats["Era"]
        assert "Mood" in cats and "Energetic" in cats["Mood"]
        assert "Style" in cats and "Electronic" in cats["Style"]
        assert "Jezik" in cats and "English" in cats["Jezik"]

    def test_statuses_not_done_scopes_values(self, repo):
        # Songs 7 & 9 are not_done; only song 9 has Genre tags (Grunge, Alt Rock),
        # and neither has artists, years, albums, publishers, or non-Genre tags.
        fv = repo.get_filter_values(statuses=["not_done"])
        assert set(fv["genres"]) == {"Alt Rock", "Grunge"}
        assert "Rock" not in fv["genres"]
        assert fv["artists"] == []
        assert fv["years"] == []
        assert fv["publishers"] == []
        assert fv["tag_categories"] == {}

    def test_statuses_done_excludes_not_done_only_values(self, repo):
        fv_done = repo.get_filter_values(statuses=["done"])
        # Alt Rock belongs only to not_done song 9
        assert "Alt Rock" not in fv_done["genres"]
        assert set(fv_done["genres"]) == {"Grunge", "Rock"}
        assert "Nirvana" in fv_done["artists"]

    def test_statuses_with_query_combines_both(self, repo):
        fv = repo.get_filter_values(
            q_search="rock", q_raw="rock", statuses=["not_done"]
        )
        assert fv["genres"] == ["Alt Rock"]
        assert fv["artists"] == []

    def test_statuses_multiple_unions_values(self, repo):
        fv_all = repo.get_filter_values()
        fv_both = repo.get_filter_values(statuses=["done", "not_done"])
        assert fv_both == fv_all

    def test_statuses_deleted_scopes_to_soft_deleted(self, populated_db):
        with sqlite3.connect(populated_db) as conn:
            conn.execute("UPDATE MediaSources SET IsDeleted = 1 WHERE SourceID = 1")
            conn.commit()
        repo = SongRepository(populated_db)
        fv_deleted = repo.get_filter_values(statuses=["deleted"])
        assert fv_deleted["artists"] == ["Nirvana"]
        assert fv_deleted["years"] == [1991]
        assert fv_deleted["publishers"] == ["DGC Records"]
        assert fv_deleted["albums"] == ["Nevermind"]
        assert fv_deleted["genres"] == ["Grunge"]
        fv_active = repo.get_filter_values()
        assert "Nirvana" not in fv_active["artists"]
        assert fv_active["publishers"] == []


# ---------------------------------------------------------------------------
# filter_slim – basic single-criterion
# ---------------------------------------------------------------------------


class TestFilterSlimArtist:
    def test_filter_by_artist_nirvana_returns_song_1(self, repo):
        rows = repo.filter_slim(artists=["Nirvana"])
        ids = {r["SourceID"] for r in rows}
        assert 1 in ids, f"Expected song 1 (SLTS), got {ids}"
        assert len(rows) == 1, f"Expected exactly 1 result, got {len(rows)}"

    def test_filter_by_artist_dave_grohl(self, repo):
        rows = repo.filter_slim(artists=["Dave Grohl"])
        ids = {r["SourceID"] for r in rows}
        # Songs 6 and 8 have Dave Grohl as Performer
        assert ids == {6, 8}, f"Expected {{6, 8}}, got {ids}"

    def test_filter_by_alias_grohlton(self, repo):
        rows = repo.filter_slim(artists=["Grohlton"])
        ids = {r["SourceID"] for r in rows}
        assert ids == {4}, f"Expected {{4}}, got {ids}"

    def test_unknown_artist_returns_empty(self, repo):
        rows = repo.filter_slim(artists=["Nobody"])
        assert rows == [], f"Expected [], got {rows}"


class TestFilterSlimContributors:
    def test_contributor_taylor_hawkins_includes_composer_role(self, repo):
        # Taylor is Performer on 3,8 and Composer on 6
        rows = repo.filter_slim(contributors=["Taylor Hawkins"])
        ids = {r["SourceID"] for r in rows}
        assert {3, 6, 8}.issubset(ids), f"Expected 3,6,8 in results, got {ids}"

    def test_contributor_does_not_return_uncredited_songs(self, repo):
        # Song 7 has zero credits
        rows = repo.filter_slim(contributors=["Dave Grohl"])
        ids = {r["SourceID"] for r in rows}
        assert 7 not in ids


class TestFilterSlimYear:
    def test_filter_by_year_1991(self, repo):
        rows = repo.filter_slim(years=[1991])
        ids = {r["SourceID"] for r in rows}
        assert ids == {1}, f"Expected {{1}}, got {ids}"

    def test_filter_by_multiple_years_is_any_of(self, repo):
        rows = repo.filter_slim(years=[1991, 1997])
        ids = {r["SourceID"] for r in rows}
        assert ids == {1, 2}, f"Expected {{1, 2}}, got {ids}"


class TestFilterSlimDecade:
    def test_filter_by_1990s_decade(self, repo):
        rows = repo.filter_slim(decades=[1990])
        ids = {r["SourceID"] for r in rows}
        # 1991, 1992, 1997 all in 1990s → songs 1, 5, 2
        assert ids == {1, 2, 5}, f"Expected {{1, 2, 5}}, got {ids}"

    def test_filter_by_2010s_decade(self, repo):
        rows = repo.filter_slim(decades=[2010])
        ids = {r["SourceID"] for r in rows}
        assert ids == {3}, f"Expected {{3}} (2016), got {ids}"


class TestFilterSlimGenre:
    def test_filter_by_grunge(self, repo):
        rows = repo.filter_slim(genres=["Grunge"])
        ids = {r["SourceID"] for r in rows}
        assert {1, 9}.issubset(ids), f"Expected 1 and 9 in results, got {ids}"

    def test_filter_by_nonexistent_genre(self, repo):
        rows = repo.filter_slim(genres=["Jazz"])
        assert rows == []


class TestFilterSlimAlbum:
    def test_filter_by_nevermind(self, repo):
        rows = repo.filter_slim(albums=["Nevermind"])
        ids = {r["SourceID"] for r in rows}
        assert ids == {1}

    def test_filter_by_tcats(self, repo):
        rows = repo.filter_slim(albums=["The Colour and the Shape"])
        ids = {r["SourceID"] for r in rows}
        assert ids == {2}


class TestFilterSlimPublisher:
    def test_filter_by_dgc_records(self, repo):
        rows = repo.filter_slim(publishers=["DGC Records"])
        ids = {r["SourceID"] for r in rows}
        assert ids == {1}

    def test_unknown_publisher_returns_empty(self, repo):
        rows = repo.filter_slim(publishers=["Nonexistent Label"])
        assert rows == []


class TestFilterSlimTags:
    def test_filter_by_era_tag(self, repo):
        rows = repo.filter_slim(tags=["Era:90s"])
        ids = {r["SourceID"] for r in rows}
        assert ids == {2}, f"Expected {{2}}, got {ids}"

    def test_filter_by_mood_tag(self, repo):
        rows = repo.filter_slim(tags=["Mood:Energetic"])
        ids = {r["SourceID"] for r in rows}
        assert ids == {1}

    def test_unknown_tag_returns_empty(self, repo):
        rows = repo.filter_slim(tags=["Mood:Chill"])
        assert rows == []


class TestFilterSlimLibrary:
    # populated_db: every song has IsActive=1 and none has a StagingOrigins row.
    def test_live_true_keeps_live_songs(self, repo):
        assert len(repo.filter_slim(live=True)) == 9

    def test_live_false_leaves_out_live_songs(self, repo):
        assert repo.filter_slim(live=False) == []

    def test_has_original_true_needs_an_original(self, repo):
        assert repo.filter_slim(has_original=True) == []

    def test_has_original_false_keeps_songs_without_one(self, repo):
        assert len(repo.filter_slim(has_original=False)) == 9


# ---------------------------------------------------------------------------
# filter_slim – status filters
# ---------------------------------------------------------------------------


class TestFilterSlimStatus:
    def test_done_returns_only_status_0(self, repo):
        rows = repo.filter_slim(statuses=["done"])
        ids = {r["SourceID"] for r in rows}
        # Status=0: songs 1,2,3,4,5,6,8
        assert ids == {1, 2, 3, 4, 5, 6, 8}, f"Unexpected done songs: {ids}"

    def test_not_done_returns_status_nonzero(self, repo):
        rows = repo.filter_slim(statuses=["not_done"])
        ids = {r["SourceID"] for r in rows}
        assert ids == {7, 9}, f"Expected {{7, 9}}, got {ids}"

    def test_missing_data_songs_have_blockers(self, repo):
        rows = repo.filter_slim(statuses=["missing_data"])
        ids = {r["SourceID"] for r in rows}
        # missing_data returns all songs with any blocker, regardless of processing status
        assert (
            7 in ids
        ), f"Song 7 (no credits/publisher/genre) not in missing_data: {ids}"
        assert 9 in ids, f"Song 9 (no credits/publisher) not in missing_data: {ids}"

    def test_ready_to_finalize_songs_have_no_blockers(self, repo):
        # In populated_db, no not-done song has all required fields → this should be empty
        rows = repo.filter_slim(statuses=["ready_to_finalize"])
        ids = {r["SourceID"] for r in rows}
        # Done songs must not appear
        assert not ids.intersection(
            {1, 2, 3, 4, 5, 6, 8}
        ), f"Done songs in ready_to_finalize: {ids}"


# ---------------------------------------------------------------------------
# filter_slim – sections AND together; inside a section "any of" unless all_of
# ---------------------------------------------------------------------------


def _ids(rows):
    return {r["SourceID"] for r in rows}


class TestFilterSlimSectionModes:
    def test_two_artists_default_to_any_of(self, repo):
        rows = repo.filter_slim(artists=["Nirvana", "Foo Fighters"])
        assert _ids(rows) == {1, 2}

    def test_two_artists_all_of_needs_both(self, repo):
        # Song 8 is the only one with Dave Grohl AND Taylor Hawkins as Performer
        rows = repo.filter_slim(
            artists=["Dave Grohl", "Taylor Hawkins"], all_of=["artists"]
        )
        assert _ids(rows) == {8}

    def test_two_artists_any_of_takes_either(self, repo):
        rows = repo.filter_slim(artists=["Dave Grohl", "Taylor Hawkins"])
        assert _ids(rows) == {3, 6, 8}

    def test_two_genres_all_of_needs_both(self, repo):
        rows = repo.filter_slim(genres=["Grunge", "Alt Rock"], all_of=["genres"])
        assert _ids(rows) == {9}

    def test_two_genres_any_of_takes_either(self, repo):
        rows = repo.filter_slim(genres=["Grunge", "Alt Rock"])
        assert _ids(rows) == {1, 9}

    def test_all_of_on_one_section_leaves_others_any_of(self, repo):
        rows = repo.filter_slim(
            genres=["Grunge", "Alt Rock"],
            artists=["Nirvana", "Foo Fighters"],
            all_of=["genres"],
        )
        assert rows == []  # genre all-of -> {9}; 9 has no performer

    def test_tag_category_all_of(self, repo):
        assert _ids(repo.filter_slim(tags=["Mood:Energetic", "Mood:Chill"])) == {1}
        rows = repo.filter_slim(
            tags=["Mood:Energetic", "Mood:Chill"], all_of=["tag:Mood"]
        )
        assert rows == []

    def test_different_tag_categories_are_separate_sections(self, repo):
        rows = repo.filter_slim(tags=["Jezik:English", "Era:90s"])
        assert rows == []  # 1 has English, 2 has 90s, none has both

    def test_sections_and_together(self, repo):
        assert _ids(repo.filter_slim(artists=["Nirvana"], years=[1991])) == {1}

    def test_sections_and_together_no_match(self, repo):
        assert repo.filter_slim(artists=["Nirvana"], years=[2000]) == []

    def test_no_or_across_sections(self, repo):
        # Nirvana (song 1) and 1997 (song 2) never meet in one song
        assert repo.filter_slim(artists=["Nirvana"], years=[1997]) == []

    def test_statuses_are_any_of(self, repo):
        rows = repo.filter_slim(statuses=["done", "not_done"])
        assert len(rows) == 9


class TestFilterSlimExclude:
    def test_not_artist_leaves_out_their_songs(self, repo):
        rows = repo.filter_slim(not_artists=["Nirvana"])
        assert _ids(rows) == {2, 3, 4, 5, 6, 7, 8, 9}

    def test_not_genre_inside_an_included_section(self, repo):
        rows = repo.filter_slim(genres=["Grunge"], not_genres=["Alt Rock"])
        assert _ids(rows) == {1}

    def test_not_year_keeps_songs_without_a_year(self, repo):
        rows = repo.filter_slim(not_years=[1991])
        assert 1 not in _ids(rows)
        assert 4 in _ids(rows)  # song 4 has no year

    def test_not_decade(self, repo):
        rows = repo.filter_slim(not_decades=[1990])
        assert not _ids(rows) & {1, 2, 5}
        assert 3 in _ids(rows)

    def test_not_tag(self, repo):
        rows = repo.filter_slim(not_tags=["Jezik:English"])
        assert 1 not in _ids(rows)
        assert len(rows) == 8

    def test_not_contributor_catches_composer_credit(self, repo):
        # Taylor Hawkins is Performer on 3 and 8, Composer on 6
        rows = repo.filter_slim(not_contributors=["Taylor Hawkins"])
        assert not _ids(rows) & {3, 6, 8}

    def test_not_album_and_not_publisher(self, repo):
        assert 1 not in _ids(repo.filter_slim(not_albums=["Nevermind"]))
        assert 1 not in _ids(repo.filter_slim(not_publishers=["DGC Records"]))


# ---------------------------------------------------------------------------
# filter_slim – no filters → empty result (not all songs)
# ---------------------------------------------------------------------------


class TestFilterSlimNoFilters:
    def test_no_filters_returns_all_songs(self, repo):
        rows = repo.filter_slim()
        # No subqueries → id_filter = "1=1" → all 9 songs
        assert len(rows) == 9, f"Expected 9 rows with no filters, got {len(rows)}"


# ---------------------------------------------------------------------------
# filter_slim – has_publisher / has_album flags
# ---------------------------------------------------------------------------


class TestFilterSlimHasPublisherHasAlbum:
    def test_flags_present_in_rows(self, repo):
        rows = repo.filter_slim(artists=["Nirvana"])
        assert len(rows) == 1
        row = rows[0]
        assert "has_publisher" in row, "Row missing 'has_publisher'"
        assert "has_album" in row, "Row missing 'has_album'"

    def test_song_with_publisher_and_album(self, repo):
        # Song 1 (SLTS): DGC Records publisher + Nevermind album
        rows = repo.filter_slim(artists=["Nirvana"])
        row = rows[0]
        assert row["has_publisher"] == 1, "Song 1 should have has_publisher=1"
        assert row["has_album"] == 1, "Song 1 should have has_album=1"

    def test_song_without_publisher(self, repo):
        # Song 2 (Everlong): no RecordingPublishers link
        rows = repo.filter_slim(artists=["Foo Fighters"])
        assert len(rows) == 1
        assert rows[0]["has_publisher"] == 0, "Song 2 should have has_publisher=0"

    def test_song_without_album(self, repo):
        # Song 7 (Hollow Song): no SongAlbums link
        rows = repo.filter_slim(statuses=["not_done"])
        by_id = {r["SourceID"]: r for r in rows}
        assert by_id[7]["has_album"] == 0, "Song 7 should have has_album=0"
