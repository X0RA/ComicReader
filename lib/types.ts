export interface SeriesStaff {
    name: string;
    native: string | null;
    role: string;
}

export interface SeriesMetadata {
    source: "anilist";
    id: number;
    malId: number | null;
    url: string;
    title: { romaji: string | null; english: string | null; native: string | null };
    synonyms: string[];
    description: string | null;
    format: string | null;
    status: string | null;
    country: string | null;
    adult: boolean;
    startDate: string | null;
    endDate: string | null;
    volumes: number | null;
    chapters: number | null;
    genres: string[];
    tags: string[];
    score: number | null;
    meanScore: number | null;
    popularity: number | null;
    cover: string | null;
    coverColor: string | null;
    banner: string | null;
    staff: SeriesStaff[];
    fetchedAt: string;
}

export interface FileDetails {
    volume?: string;
    chapter?: string;
    part?: string;
    year?: string;
    language?: string;
    edition?: string;
}

export interface VolumeCover {
    volume: string;
    language: string;
    url: string;
    source: string;
}

export interface BookEdition {
    source: string;
    url: string;
    title: string;
    volume: string | null;
    language: string;
    isbn: string[];
    publishers: string[];
    published: string | null;
    pages: number | null;
    cover: string | null;
}

export interface VolumeMetadata {
    number: string | null;
    part: string | null;
    cover: VolumeCover | null;
    edition: BookEdition | null;
    editionMatch: "suggested" | "none";
}

export interface ComicMetadata extends FileDetails {
    title: string;
    displayName: string;
    source: "anilist" | "folder" | "filename" | "manual";
    series: SeriesMetadata | null;
    tags: string[];
    publication?: VolumeMetadata;
    inferred?: FileDetails;
    overrides?: FileDetails & { title?: string; tags?: string[] };
}

// Base type for both files and folders
export interface BaseItem {
    id: string;
    name: string;
    type: "folder" | "file";
}

// Folder type extends BaseItem and includes an array of children items
export interface Folder extends BaseItem {
    type: "folder";
    children: ContentItem[];
    sourceId?: string;
    sourceUrl?: string;
    isDefaultSource?: boolean;
}

// File type extends BaseItem with file-specific properties
export interface File extends BaseItem {
    type: "file";
    size: number;
    readStatus: "in_progress" | "completed" | "unread";
    lastPage: number;
    totalPages: number;
    extension: string;
    link: string;
    displayName?: string;
    metadata?: ComicMetadata;
}

// A union type representing either a Folder or a File
export type ContentItem = Folder | File;
