import { getCollection } from "astro:content";
import type { Book } from "../data/books";

/** 책을 읽고 쓴 공개 글을 먼저 쓴 순서로 돌려준다. */
export async function getBookPosts(book: Book) {
	return (await getCollection("blog"))
		.filter((post) => post.data.visible !== false && post.data.series === book.series)
		.sort((a, b) => a.data.date.valueOf() - b.data.date.valueOf());
}
