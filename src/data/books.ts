import type { ImageMetadata } from "astro";
import developerWriting from "../assets/books/developer-writing.jpg";
import effectiveJava from "../assets/books/effective-java.jpg";
import growingTogether from "../assets/books/growing-together.jpg";
import httpDefinitiveGuide from "../assets/books/http-definitive-guide.jpg";
import operatingSystemConcepts from "../assets/books/operating-system-concepts.jpg";
import optimizingJava from "../assets/books/optimizing-java.jpg";
import realMysql from "../assets/books/real-mysql.jpg";
import systemDesignInterview from "../assets/books/system-design-interview.jpg";

export interface Book {
	/** 글 목록 주소: /books/<slug>/ */
	slug: string;
	title: string;
	cover: ImageMetadata;
	/** 실제 책의 [가로, 세로] 크기(mm). 온라인 서점의 「쪽수/크기」 값이다. */
	size: [number, number];
	/** 글 frontmatter의 series 값. 공개 글이 없으면 표지만 보여 준다. */
	series: string;
}

// 위에 있는 책이 책장 앞쪽에 놓인다.
export const books: Book[] = [
	{ slug: "system-design-interview", title: "대규모 시스템 설계 기초", cover: systemDesignInterview, size: [174, 226], series: "대규모 시스템 설계 기초" },
	{ slug: "operating-system-concepts", title: "운영체제", cover: operatingSystemConcepts, size: [189, 260], series: "운영체제" },
	{ slug: "optimizing-java", title: "자바 최적화", cover: optimizingJava, size: [184, 235], series: "자바 최적화" },
	{ slug: "http-definitive-guide", title: "HTTP 완벽 가이드", cover: httpDefinitiveGuide, size: [188, 240], series: "HTTP 완벽 가이드" },
	{ slug: "real-mysql", title: "Real MySQL 8.0 1권", cover: realMysql, size: [188, 239], series: "Real MySQL 8.0" },
	{ slug: "growing-together", title: "함께 자라기", cover: growingTogether, size: [144, 220], series: "함께 자라기" },
	{ slug: "developer-writing", title: "개발자의 글쓰기", cover: developerWriting, size: [152, 210], series: "개발자의 글쓰기" },
	{ slug: "effective-java", title: "이펙티브 자바 3판", cover: effectiveJava, size: [171, 224], series: "Effective Java" },
];
