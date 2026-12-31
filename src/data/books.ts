import type { ImageMetadata } from "astro";
import developerWriting from "../assets/books/developer-writing.jpg";
import effectiveJava from "../assets/books/effective-java.jpg";
import growingTogether from "../assets/books/growing-together.jpg";
import httpDefinitiveGuide from "../assets/books/http-definitive-guide.jpg";
import operatingSystemConcepts from "../assets/books/operating-system-concepts.jpg";
import optimizingJava from "../assets/books/optimizing-java.jpg";
import realMysql from "../assets/books/real-mysql.jpg";

export interface Book {
	title: string;
	cover: ImageMetadata;
	/** 책을 읽고 쓴 글의 slug. 없으면 표지만 보여 준다. */
	post?: string;
}

// 위에 있는 책이 책장 앞쪽에 놓인다.
export const books: Book[] = [
	{ title: "운영체제", cover: operatingSystemConcepts },
	{ title: "자바 최적화", cover: optimizingJava },
	{ title: "HTTP 완벽 가이드", cover: httpDefinitiveGuide },
	{ title: "Real MySQL 8.0 1권", cover: realMysql },
	{ title: "함께 자라기", cover: growingTogether, post: "growing-together" },
	{ title: "개발자의 글쓰기", cover: developerWriting, post: "smart-convention" },
	{ title: "이펙티브 자바 3판", cover: effectiveJava, post: "java/effective-java/item-05" },
];
